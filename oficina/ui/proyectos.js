/* Proyectos (docs/plan-proyectos.md): cosas de semanas o meses que la oficina sigue. Viven dentro de Trabajo: arriba de
   su vista va una franja con los activos (trabajo.js) y los hitos aparecen en la agenda el día que vencen. Desde ahí:
   - La lista entera (modo «proyectos», #/trabajo/proyectos, «Ver todos»): arriba los trabados, después los que están en
     curso y los pausados; plegados al pie, los terminados y los asuntos que siguen los agentes. Cada fila: el título y
     UNA línea (estado · próximo hito, o por qué está trabado).
   - La página de un proyecto (modo «proyecto»): el objetivo arriba, los hitos, y la bitácora y lo vinculado plegados; el
     resto en «⋯». Menos cosas a la vez: la app ya se ve cargada.
   Los datos: GET /api/proyectos y /api/proyectos/<slug> (backend/src/proyectos.ts). */
window.App = window.App || {};
App.Proyectos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var datos = null;          // {proyectos, total} de la última carga
  var abierto = null;        // slug del proyecto que se ve
  var actual = null;         // el proyecto que se ve (completo)
  var asuntos = null;        // GET /api/seguimiento: lo que los agentes tienen en seguimiento
  var pedido = 0;
  var plegado = { bitacora: true, vinculos: true, cerrados: true, asuntos: true };
  var desdeTrabajo = false;  // el proyecto se abrió desde la franja de Trabajo: «‹» vuelve ahí y no a la lista
  var desdeSlug = null;      // el que se pidió desde la franja y todavía no se abrió
  /* lo que suman otras etapas: acciones de la cabecera de la lista y del proyecto (buscar, revisión…) */
  var extras = { lista: [], vacio: [], proyecto: [], cuerpo: [], arriba: [] };

  var ESTADOS = { abierto: 'En curso', esperando: 'Esperando', pausado: 'En pausa', terminado: 'Terminado', descartado: 'Descartado' };
  var REVISION = { no: 'Sin revisión', semanal: 'Cada semana', quincenal: 'Cada 15 días', mensual: 'Cada mes' };
  /* la revisión periódica llega con la etapa 4 (docs/plan-proyectos.md): hasta entonces el formulario no la ofrece */
  var REVISION_ACTIVA = true;
  function enLista() { return App.modoDerecho && App.modoDerecho() === 'proyectos'; }
  function enProyecto() { return App.modoDerecho && App.modoDerecho() === 'proyecto'; }
  function quien(id) {
    if (!id || id === 'persona') return 'vos';
    var a = App.agente(id);
    return a ? a.nombre : id;
  }
  function fechaCorta(f) {
    if (!f) return '';
    var d = new Date(f + 'T12:00:00');
    if (isNaN(d)) return f;
    var hoy = new Date(); hoy.setHours(12, 0, 0, 0);
    var dias = Math.round((d - hoy) / 86400000);
    if (dias === 0) return 'hoy';
    if (dias === 1) return 'mañana';
    if (dias === -1) return 'ayer';
    return d.toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '');
  }
  /* la línea de debajo del título: por qué está trabado, o estado · próximo hito */
  function bajada(p) {
    if (p.trabado) return p.motivo.charAt(0).toUpperCase() + p.motivo.slice(1);
    var partes = [ESTADOS[p.estado] || p.estado];
    if (p.proximoHito) partes.push(p.proximoHito.texto + (p.proximoHito.fecha ? ' (' + fechaCorta(p.proximoHito.fecha) + ')' : ''));
    else if (p.objetivo) partes.push(p.objetivo);
    return partes.join(' · ');
  }

  /* ---------------- la lista ---------------- */
  function abrir() {
    var m = App.modoDerecho && App.modoDerecho();
    if (m === 'agente' && App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    abierto = null; actual = null; desdeTrabajo = false;
    App.abrirDerecho('proyectos');
    cargar(!datos);
  }
  function cargar(conGiro) {
    if (!enLista()) return;
    var n = ++pedido, der = App.dom.derecho;
    if (conGiro || !datos) App.add(App.vaciar(der), cabecera(), h('div.der-cuerpo', App.cargando('Trayendo los proyectos…')));
    var traerAsuntos = api().get('/api/seguimiento').then(function (r) { return r.asuntos || []; }, function () { return []; });
    Promise.all([api().get('/api/proyectos', { estado: 'todos' }), traerAsuntos]).then(function (rs) {
      if (n !== pedido || !enLista()) return;
      datos = rs[0]; asuntos = rs[1];
      pintar();
    }).catch(function (e) {
      if (n !== pedido || !enLista()) return;
      App.add(App.vaciar(der), cabecera(), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }
  function recargar() { if (enLista()) cargar(false); else if (enProyecto() && abierto) ver(abierto, true); }
  function cabecera(sinNuevo) {
    var nuevo = sinNuevo ? null : h('button.btn.primario.chico.proy-nuevo', { title: 'Nuevo proyecto', 'aria-label': 'Nuevo proyecto', onclick: function () { editar(null); } },
      App.icono('mas'), h('span.btn-txt', 'Nuevo'));
    var mas = extras.lista.length ? function () { return extras.lista.map(function (f) { return f(); }).filter(Boolean); } : null;
    return App.cabPanel({ icono: 'bandera', titulo: 'Proyectos', volver: volverTrabajo(), acciones: nuevo ? [nuevo] : null, mas: mas, clase: 'proy-cab' });
  }
  function pintar() {
    if (!enLista() || !datos) return;
    var der = App.dom.derecho;
    var viejo = der.querySelector('.der-cuerpo'), scroll = viejo ? viejo.scrollTop : 0;
    var cuerpo = h('div.cuerpo-panel.proy-cuerpo'), scroller = h('div.der-cuerpo', cuerpo);
    var ps = datos.proyectos || [];
    App.add(App.vaciar(der), cabecera(!ps.length), scroller);
    extras.arriba.forEach(function (f) { var n = f(); if (n) App.add(cuerpo, n); });
    if (!ps.length) {
      var botones = extras.vacio.map(function (f) { return f(); }).filter(Boolean);
      botones.push(h('button.btn' + (botones.length ? '' : '.primario'), { onclick: function () { editar(null); } }, App.icono('mas'), 'Nuevo proyecto'));
      App.add(cuerpo, App.vacio('bandera', 'Todavía no hay proyectos',
        'Un proyecto es algo de semanas o meses (lanzar algo, llevar una cuenta, un trámite largo): junta las tareas, los flujos, las entregas y las charlas que tienen que ver, y va contando cómo viene.',
        botones));
      if (asuntos && asuntos.length) App.add(cuerpo, seccionAsuntos());
      return;
    }
    var activos = ps.filter(function (p) { return p.estado !== 'terminado' && p.estado !== 'descartado'; });
    var trabados = activos.filter(function (p) { return p.trabado; });
    var enCurso = activos.filter(function (p) { return !p.trabado && p.estado !== 'pausado'; });
    var pausados = activos.filter(function (p) { return !p.trabado && p.estado === 'pausado'; });
    var cerrados = ps.filter(function (p) { return p.estado === 'terminado' || p.estado === 'descartado'; });
    if (trabados.length) App.add(cuerpo, App.seccion('Trabados', App.caja(trabados.map(fila)), { cuenta: String(trabados.length) }));
    if (enCurso.length) App.add(cuerpo, App.seccion('En curso', App.caja(enCurso.map(fila)), { cuenta: String(enCurso.length) }));
    if (pausados.length) App.add(cuerpo, App.seccion('En pausa', App.caja(pausados.map(fila)), { cuenta: String(pausados.length) }));
    if (!activos.length) App.add(cuerpo, h('p.ayuda', 'No hay proyectos en curso.'));
    /* al pie y plegados: los terminados y los asuntos de los agentes */
    if (cerrados.length) App.add(cuerpo, plegable('cerrados', 'Terminados', cerrados.length, App.caja(cerrados.map(fila))));
    if (asuntos && asuntos.length) App.add(cuerpo, seccionAsuntos());
    scroller.scrollTop = scroll;
  }
  /* los asuntos de todos los agentes juntos, plegados al pie de la lista: lo que quedó sin movimiento arriba. Los de la
     secretaría son privados: se ven acá (son tuyos) pero no van al parte ni los lee el coordinador */
  function seccionAsuntos() {
    var trabados = asuntos.filter(function (t) { return t.trabado; });
    var resto = asuntos.filter(function (t) { return !t.trabado; });
    function filaA(t) {
      var a = App.agente(t.agente) || { id: t.agente, nombre: t.agente };
      return App.MemoriaAgente.filaAsunto(a, t, { marca: a, title: a.nombre + ' · ' + t.titulo, botones: true, alCambiar: function () { cargar(false); } });
    }
    var hijos = [h('p.ayuda', 'Lo que cada agente tiene en seguimiento.' + (trabados.length ? ' Arriba, lo que quedó sin movimiento.' : ''))];
    if (trabados.length) hijos.push(App.caja(trabados.map(filaA)));
    if (resto.length) hijos.push(App.caja(resto.map(filaA)));
    return plegable('asuntos', 'Asuntos de los agentes', asuntos.length, hijos);
  }
  function fila(p) {
    return App.fila({ marca: 'bandera', tono: p.trabado ? 'aviso' : p.estado === 'terminado' ? 'ok' : null, titulo: p.titulo, sub: bajada(p),
      title: p.objetivo || p.titulo, clase: 'proy-fila', alTocar: function () { ver(p.slug); } });
  }

  /* ---------------- un proyecto ---------------- */
  function ver(slug, sinGiro) {
    var m = App.modoDerecho && App.modoDerecho();
    if (m === 'agente' && App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    if (slug !== abierto || !enProyecto()) desdeTrabajo = desdeSlug === slug;
    desdeSlug = null;
    abierto = slug;
    var n = ++pedido, der = App.dom.derecho;
    App.abrirDerecho('proyecto');
    if (!sinGiro || !actual || actual.slug !== slug) {
      App.add(App.vaciar(der), App.cabPanel({ icono: 'bandera', titulo: 'Proyecto', volver: volverLista() }), h('div.der-cuerpo', App.cargando('Abriendo el proyecto…')));
    }
    return api().get('/api/proyectos/' + encodeURIComponent(slug)).then(function (r) {
      if (n !== pedido || !enProyecto() || abierto !== slug) return;
      actual = r.proyecto;
      pintarProyecto();
    }).catch(function (e) {
      if (n !== pedido || !enProyecto()) return;
      App.add(App.vaciar(der), App.cabPanel({ icono: 'bandera', titulo: 'Proyecto', volver: volverLista() }), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }
  function volverTrabajo() { return { texto: 'Trabajo', accion: function () { App.Nav.ir('#/trabajo'); } }; }
  function volverLista() { return desdeTrabajo ? volverTrabajo() : { texto: 'Proyectos', accion: function () { App.Nav.ir('#/trabajo/proyectos'); } }; }
  function poner(r) { if (r && r.proyecto) { actual = r.proyecto; datos = null; etiquetas = {}; pintarProyecto(); } }
  function fallo(e) { App.aviso(e.message || 'No pude guardar.', true); }

  function menuProyecto() {
    var p = actual, slug = p.slug;
    var items = extras.proyecto.map(function (f) { return f(p); }).filter(Boolean);
    if (p.trabado) items.unshift({ texto: 'Sigue bien así', icono: 'ok', nota: 'saca el aviso de trabado', accion: function () {
      api().post('/api/proyectos/' + encodeURIComponent(p.slug) + '/bitacora', { texto: 'Lo miré: sigue bien así.' }).then(function (r) { datos = null; poner(r); }).catch(fallo);
    } });
    if (activo(p)) items.unshift({ texto: 'Anotar un avance', icono: 'lapiz', accion: anotar },
      { texto: 'Vincular una tarea o flujo…', icono: 'reloj', accion: function () { vincularAlgo(p); } });
    if (items.length) items.push('-');
    items.push({ texto: 'Editar', icono: 'lapiz', accion: function () { editar(p); } });
    items.push({ texto: 'Cambiar estado…', icono: 'flecha', accion: function () { cambiarEstado(p); } });
    items.push('-');
    items.push({ texto: 'Ver el archivo', icono: 'parte', accion: function () {
      api().get('/api/proyectos/' + encodeURIComponent(slug) + '/texto').then(function (r) {
        var hj = App.hoja({ titulo: p.titulo, ancho: 680 });
        App.add(hj.cuerpo, h('p.ayuda', r.ruta + ' · lo podés editar a mano desde Archivos.'), h('pre.proy-texto', r.texto));
        App.add(hj.pie, App.boton.listo(hj));
      }).catch(fallo);
    } });
    items.push({ texto: 'Borrar proyecto', icono: 'papelera', peligro: true, accion: function () {
      App.confirmar('¿Borrar «' + p.titulo + '»?', 'Se borra el proyecto con su bitácora. Las tareas, flujos y charlas vinculadas no se tocan. No se puede deshacer.', 'Borrar', true).then(function (si) {
        if (!si) return;
        api().del('/api/proyectos/' + encodeURIComponent(slug)).then(function () { datos = null; App.Nav.ir('#/trabajo/proyectos'); }).catch(fallo);
      });
    } });
    return items;
  }

  function cambiarEstado(p) {
    var el = App.elegir({ forma: 'lista', valor: p.estado, etiqueta: 'Estado', opciones: ['abierto', 'esperando', 'pausado', 'terminado', 'descartado'].map(function (e) { return { valor: e, titulo: ESTADOS[e] }; }) });
    var hj = App.hoja({ titulo: 'Estado de «' + p.titulo + '»', ancho: 420 });
    var ok = h('button.btn.primario', { onclick: function () {
      if (el.valor() === p.estado) { hj.cerrar(); return; }
      ok.disabled = true;
      api().patch('/api/proyectos/' + encodeURIComponent(p.slug), { estado: el.valor() }).then(function (r) { hj.cerrar(); datos = null; poner(r); }).catch(function (e) { ok.disabled = false; fallo(e); });
    } }, 'Cambiar');
    App.add(hj.cuerpo, el);
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }
  function activo(p) { return p.estado === 'abierto' || p.estado === 'esperando' || p.estado === 'pausado'; }

  /* «Pedir revisión»: el responsable mira cómo viene y lo deja en la Bandeja (no cambia el plan solo) */
  function botonRevision(p) {
    var url = '/api/proyectos/' + encodeURIComponent(p.slug) + '/revision';
    var b = h('button.btn.primario.chico', { type: 'button', onclick: function () {
      b.disabled = true;
      api().post(url, {}).then(function () {
        App.aviso((p.responsable === 'persona' ? 'Lo reviso' : quien(p.responsable) + ' lo revisa') + ': te llega a la Bandeja.');
      }).catch(function (e) { b.disabled = false; fallo(e); });
    } }, App.icono('chispa'), 'Pedir revisión');
    api().get(url).then(function (r) { if (r.corriendo) { b.disabled = true; b.title = 'Lo está revisando'; } }).catch(function () {});
    return b;
  }

  /* vincular a mano una tarea o un flujo (lo vinculado entra solo a la bitácora) */
  function vincularAlgo(p) {
    Promise.all([
      api().get('/api/tareas').then(function (r) { return r.tareas || []; }).catch(function () { return []; }),
      api().get('/api/flujos').then(function (r) { return r.flujos || []; }).catch(function () { return []; })
    ]).then(function (rs) {
      var ya = {};
      p.vinculos.forEach(function (v) { ya[v.tipo + ':' + v.ref] = true; });
      var ops = rs[0].filter(function (t) { return !ya['tarea:' + t.id]; }).map(function (t) { return { valor: 'tarea:' + t.id, titulo: t.nombre, sub: 'Tarea', tit: t.nombre }; })
        .concat(rs[1].filter(function (f) { return !ya['flujo:' + f.id]; }).map(function (f) { return { valor: 'flujo:' + f.id, titulo: f.nombre, sub: 'Flujo', tit: f.nombre }; }));
      var hj = App.hoja({ titulo: 'Vincular a «' + p.titulo + '»', ancho: 480 });
      if (!ops.length) {
        App.add(hj.cuerpo, h('p.ayuda', 'No hay tareas ni flujos para vincular.'));
        App.add(hj.pie, App.boton.listo(hj));
        return;
      }
      var el = App.elegir({ forma: 'lista', valor: ops[0].valor, etiqueta: 'Qué', opciones: ops });
      var ok = h('button.btn.primario', { onclick: function () {
        var o = ops.filter(function (x) { return x.valor === el.valor(); })[0];
        if (!o) return;
        ok.disabled = true;
        var i = o.valor.indexOf(':');
        api().post('/api/proyectos/' + encodeURIComponent(p.slug) + '/vinculos', { tipo: o.valor.slice(0, i), ref: o.valor.slice(i + 1), titulo: o.tit })
          .then(function (r) { hj.cerrar(); etiquetas = {}; poner(r); }).catch(function (e) { ok.disabled = false; fallo(e); });
      } }, 'Vincular');
      App.add(hj.cuerpo, h('p.ayuda', 'Cuando corra, termine o se trabe, queda anotado en la bitácora.'), el);
      App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    });
  }

  /* qué proyecto tiene vinculada cada tarea o flujo (para nombrarlo en Trabajo); se trae de a poco y se cachea */
  var etiquetas = {};
  function de(tipo, ref) {
    var c = etiquetas[tipo];
    if (!c || c.hasta < Date.now()) {
      if (!c || !c.pidiendo) {
        etiquetas[tipo] = Object.assign(c || { mapa: {} }, { pidiendo: true, hasta: Date.now() + 60000 });
        api().get('/api/proyectos/vinculados?tipo=' + encodeURIComponent(tipo)).then(function (r) {
          var antes = JSON.stringify((etiquetas[tipo] || {}).mapa || {}), mapa = r.vinculados || {};
          etiquetas[tipo] = { mapa: mapa, hasta: Date.now() + 60000 };
          /* llegaron (o cambiaron): Trabajo se vuelve a pintar con lo que ya tiene, sin pedir nada */
          if (JSON.stringify(mapa) !== antes && App.Trabajo && App.Trabajo.repintar) App.Trabajo.repintar();
          if (JSON.stringify(mapa) !== antes && tipo === 'corrida' && App.Flujos && App.Flujos.alEtiquetas) App.Flujos.alEtiquetas();
        }).catch(function () { etiquetas[tipo].pidiendo = false; });
      }
    }
    var xs = (etiquetas[tipo] && etiquetas[tipo].mapa[ref]) || [];
    return xs.length ? xs[0].titulo : '';
  }
  /* lo mismo, con el slug para poder abrirlo: {slug, titulo} | null */
  function vinculado(tipo, ref) {
    if (!de(tipo, ref)) return null;
    return etiquetas[tipo].mapa[ref][0];
  }

  function hoyLocal() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function pintarProyecto() {
    if (!enProyecto() || !actual) return;
    var p = actual, der = App.dom.derecho;
    var viejo = der.querySelector('.der-cuerpo'), scroll = viejo ? viejo.scrollTop : 0;
    var estado = p.trabado ? App.estado('te_espera', { texto: 'Trabado', title: p.motivo }) : App.estado(p.estado === 'terminado' ? 'listo' : p.estado === 'pausado' ? 'en_pausa' : p.estado === 'descartado' ? 'descartada' : 'trabajando', { texto: ESTADOS[p.estado] });
    if (!p.trabado && (p.estado === 'abierto' || p.estado === 'esperando')) estado = h('span.insignia.estado', ESTADOS[p.estado]);
    var cab = App.cabPanel({ icono: 'bandera', titulo: p.titulo, volver: volverLista(), estado: estado,
      sub: 'Responsable: ' + quien(p.responsable) + (p.participan && p.participan.length ? ' · con ' + p.participan.map(quien).join(', ') : ''),
      mas: menuProyecto });
    var cuerpo = h('div.cuerpo-panel.proy-ficha'), scroller = h('div.der-cuerpo', cuerpo);
    App.add(App.vaciar(der), cab, scroller);

    /* el objetivo arriba, con la acción principal */
    /* la acción principal: pedir que el responsable lo revise (anotar quedó en el ⋯) */
    var principal = (extras.cuerpo.map(function (f) { return f(p); }).filter(Boolean)[0]) ||
      (activo(p) ? botonRevision(p) : h('button.btn.chico', { type: 'button', onclick: function () {
        api().patch('/api/proyectos/' + encodeURIComponent(p.slug), { estado: 'abierto' }).then(function (r) { datos = null; poner(r); }).catch(fallo);
      } }, App.icono('recargar'), 'Reabrir'));
    App.add(cuerpo, h('div.proy-objetivo',
      p.objetivo ? h('p.proy-obj-txt', p.objetivo) : h('p.proy-obj-txt.tenue', 'Sin objetivo todavía. Contá para qué es en «Editar».'),
      p.trabado ? App.avisoCaja('aviso', 'Trabado: ' + p.motivo + '.') : null,
      h('div.proy-obj-acc', principal)));

    /* hitos */
    var filas = p.hitos.map(function (x, i) { return filaHito(x, i); });
    var agregar = h('button.btn.chico.fantasma', { type: 'button', onclick: nuevoHito }, App.icono('mas'), 'Hito');
    App.add(cuerpo, App.seccion('Hitos', filas.length ? App.caja(filas) : h('p.ayuda', 'Sin hitos. Un hito es un paso con fecha («Landing publicada para el 20»).'),
      { cuenta: p.hitos.length ? p.resumenHitos.hechos + '/' + p.resumenHitos.total : null, accion: agregar }));

    /* bitácora y vinculado, plegados */
    var bit = p.bitacora.slice().reverse();
    App.add(cuerpo, plegable('bitacora', 'Bitácora', bit.length, bit.map(function (e) {
      return h('div.proy-bit', h('span.proy-bit-cuando', fechaCorta(e.cuando)), h('span.proy-bit-txt', e.origen ? h('b', e.origen + ': ') : null, e.texto));
    })));
    if (p.vinculos.length) App.add(cuerpo, plegable('vinculos', 'Vinculado', p.vinculos.length, App.caja(p.vinculos.map(filaVinculo))));
    App.add(cuerpo, h('p.ayuda.proy-pie', (REVISION_ACTIVA ? REVISION[p.revision] + ' · ' : '') + 'Se movió ' + (p.diasSinMovimiento === 0 ? 'hoy' : 'hace ' + App.plural(p.diasSinMovimiento, 'día', 'días'))));
    scroller.scrollTop = scroll;
  }
  function plegable(clave, titulo, cuenta, hijos) {
    var abierta = !plegado[clave];
    var cuerpo = h('div.proy-plegable' + (abierta ? '' : '.oculto'), hijos);
    var tit = h('button.trab-plegar' + (abierta ? '.abierto' : ''), { type: 'button', 'aria-expanded': abierta ? 'true' : 'false', onclick: function () {
      abierta = !abierta; plegado[clave] = !abierta;
      tit.classList.toggle('abierto', abierta); tit.setAttribute('aria-expanded', abierta ? 'true' : 'false');
      cuerpo.classList.toggle('oculto', !abierta);
    } }, App.icono('abajo'), titulo);
    return App.seccion(tit, cuerpo, { cuenta: String(cuenta) });
  }
  function filaHito(x, i) {
    var slug = actual.slug;
    var marcar = h('button.proy-check' + (x.hecho ? '.hecho' : ''), { type: 'button', title: x.hecho ? 'Marcar pendiente' : 'Marcar cumplido', 'aria-pressed': x.hecho ? 'true' : 'false',
      onclick: function (ev) { ev.stopPropagation(); api().patch('/api/proyectos/' + encodeURIComponent(slug) + '/hitos/' + i, { hecho: !x.hecho, esperado: x.texto }).then(poner).catch(fallo); } },
      x.hecho ? App.icono('ok') : null);
    var vencido = !x.hecho && x.fecha && x.fecha < hoyLocal();
    return App.fila({ marca: marcar, titulo: x.texto, clase: 'proy-hito' + (x.hecho ? '.hecho' : ''),
      sub: x.fecha ? (vencido ? 'Venció ' : 'Para ') + fechaCorta(x.fecha) : null,
      mas: [
        { texto: 'Cambiar fecha', icono: 'calendario', accion: function () {
          App.preguntar('Fecha del hito', 'AAAA-MM-DD (vacío para sacarla)', x.fecha).then(function (f) {
            if (f === null && !x.fecha) return;
            api().patch('/api/proyectos/' + encodeURIComponent(slug) + '/hitos/' + i, { fecha: f || '', esperado: x.texto }).then(poner).catch(fallo);
          });
        } },
        { texto: 'Sacar hito', icono: 'papelera', peligro: true, accion: function () { api().del('/api/proyectos/' + encodeURIComponent(slug) + '/hitos/' + i + '?esperado=' + encodeURIComponent(x.texto)).then(poner).catch(fallo); } }
      ] });
  }
  var ICONO_VINCULO = { charla: 'charla', tarea: 'reloj', flujo: 'flujo', corrida: 'flujo', entrega: 'bandeja', tema: 'parte', reunion: 'reunion' };
  var NOMBRE_VINCULO = { charla: 'Charla', tarea: 'Tarea', flujo: 'Flujo', corrida: 'Cadena', entrega: 'Entrega', tema: 'Seguimiento', reunion: 'Reunión' };
  function abrirVinculo(v) {
    if (v.tipo === 'tarea') App.Nav.ir('#/trabajo/tareas/' + encodeURIComponent(v.ref));
    else if (v.tipo === 'flujo') App.Nav.ir('#/trabajo/flujos/ver/' + encodeURIComponent(v.ref));
    else if (v.tipo === 'corrida') App.Nav.ir('#/trabajo/flujos/' + encodeURIComponent(v.ref));
    else if (v.tipo === 'entrega') App.Nav.ir('#/archivos/entregables/' + encodeURIComponent(v.ref));
    else if (v.tipo === 'reunion') App.Nav.ir('#/reuniones/' + encodeURIComponent(v.ref));
    else if (v.tipo === 'charla') {
      var ag = (v.ref.split(':')[1]) || '';
      var sid = v.ref.split(':')[0];
      if (ag && App.agente(ag)) App.Nav.ir('#/equipo/' + encodeURIComponent(ag) + '/' + sid);
    }
    else if (v.tipo === 'tema') { var x = v.ref.split('/'); if (x[0] && App.agente(x[0])) App.Nav.ir('#/equipo/' + encodeURIComponent(x[0]) + '/notas'); }
  }
  function filaVinculo(v) {
    var slug = actual.slug;
    return App.fila({ marca: ICONO_VINCULO[v.tipo] || 'enlace', titulo: v.titulo || v.ref, sub: NOMBRE_VINCULO[v.tipo] || v.tipo, cmp: true,
      alTocar: function () { abrirVinculo(v); },
      mas: [{ texto: 'Desvincular', icono: 'cerrar', accion: function () {
        api().del('/api/proyectos/' + encodeURIComponent(slug) + '/vinculos?tipo=' + encodeURIComponent(v.tipo) + '&ref=' + encodeURIComponent(v.ref)).then(poner).catch(fallo);
      } }] });
  }

  function anotar() {
    var slug = actual.slug;
    var inp = h('textarea.campo', { rows: 3, placeholder: 'Qué pasó: un avance, una decisión, algo que se supo', maxlength: 600 });
    var hj = App.hoja({ titulo: 'Anotar un avance', ancho: 480 });
    var ok = h('button.btn.primario', { onclick: function () {
      var t = inp.value.trim(); if (!t) { inp.focus(); return; }
      ok.disabled = true;
      api().post('/api/proyectos/' + encodeURIComponent(slug) + '/bitacora', { texto: t }).then(function (r) { hj.cerrar(); plegado.bitacora = false; poner(r); }).catch(function (e) { ok.disabled = false; fallo(e); });
    } }, 'Anotar');
    App.add(hj.cuerpo, inp);
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    setTimeout(function () { inp.focus(); }, 50);
  }
  function nuevoHito() {
    var slug = actual.slug;
    var txt = h('input.campo', { placeholder: 'Por ejemplo: Landing publicada', maxlength: 200 });
    var fecha = h('input.campo', { type: 'date' });
    var hj = App.hoja({ titulo: 'Nuevo hito', ancho: 440 });
    var ok = h('button.btn.primario', { onclick: function () {
      var t = txt.value.trim(); if (!t) { txt.focus(); return; }
      ok.disabled = true;
      api().post('/api/proyectos/' + encodeURIComponent(slug) + '/hitos', { texto: t, fecha: fecha.value || '' }).then(function (r) { hj.cerrar(); poner(r); }).catch(function (e) { ok.disabled = false; fallo(e); });
    } }, 'Agregar');
    App.add(hj.cuerpo, App.grupoForm([['Hito', txt, { ancho: true }], ['Para cuándo', fecha, { opcional: true }]]));
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    setTimeout(function () { txt.focus(); }, 50);
  }

  /* ---------------- crear y editar ---------------- */
  function opcionesQuien() {
    var o = [{ valor: 'persona', titulo: 'Vos', icono: 'personas' }];
    ((App.E.oficina && App.E.oficina.agentes) || []).forEach(function (a) { o.push({ valor: a.id, titulo: a.nombre, retrato: a }); });
    return o;
  }
  /* `p`: el proyecto a editar, o null para uno nuevo. `pre`: valores iniciales de uno nuevo (desde una charla, la búsqueda…). */
  function editar(p, pre) {
    pre = pre || {};
    var base = p || pre;
    var tit = h('input.campo', { value: base.titulo || '', placeholder: 'Por ejemplo: Lanzar la tienda online', maxlength: 80 });
    var obj = h('textarea.campo', { rows: 2, placeholder: 'Para qué es, en una o dos líneas', maxlength: 300 }, base.objetivo || '');
    var resp = App.elegir({ forma: 'chips', valor: base.responsable || (App.secretaria && App.secretaria() ? App.secretaria().id : 'persona'), opciones: opcionesQuien(), etiqueta: 'Responsable' });
    var part = App.elegir({ forma: 'chips', multiple: true, valor: (base.participan || []).slice(), opciones: opcionesQuien().slice(1), etiqueta: 'Participan' });
    var rev = App.elegir({ forma: 'segmento', valor: base.revision || 'semanal', etiqueta: 'Revisión',
      opciones: [{ valor: 'no', titulo: 'No' }, { valor: 'semanal', titulo: 'Semanal' }, { valor: 'quincenal', titulo: '15 días' }, { valor: 'mensual', titulo: 'Mensual' }] });
    var hj = App.hoja({ titulo: p ? 'Editar proyecto' : 'Nuevo proyecto', ancho: 560 });
    var ok = h('button.btn.primario', { onclick: guardar }, p ? 'Guardar' : 'Crear');
    App.add(hj.cuerpo, App.grupoForm([
      ['Nombre', tit, { ancho: true }],
      ['Objetivo', obj, { ancho: true, opcional: true }],
      ['Responsable', resp, { ancho: true, ayuda: 'Quien lo lleva: anota los avances y lo revisa.' }],
      ['Participan', part, { ancho: true, opcional: true }]
    ].concat(REVISION_ACTIVA ? [['Revisión', rev, { ayuda: 'Cada cuánto el responsable mira cómo viene y te propone el próximo paso.' }]] : [])));
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    setTimeout(function () { tit.focus(); }, 50);
    function guardar() {
      var t = tit.value.trim(); if (!t) { tit.focus(); return; }
      var cuerpo = { titulo: t, objetivo: obj.value.trim(), responsable: resp.valor(), participan: part.valor().filter(function (x) { return x !== resp.valor(); }) };
      if (REVISION_ACTIVA) cuerpo.revision = rev.valor();
      if (!p && pre.hitos) cuerpo.hitos = pre.hitos;
      if (!p && pre.vinculos) cuerpo.vinculos = pre.vinculos;
      if (!p && pre.nota) cuerpo.nota = pre.nota;
      ok.disabled = true;
      var pedidoGuardar = p ? api().patch('/api/proyectos/' + encodeURIComponent(p.slug), cuerpo) : api().post('/api/proyectos', cuerpo);
      pedidoGuardar.then(function (r) {
        hj.cerrar(); datos = null;
        if (p) poner(r); else App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(r.proyecto.slug));
        if (pre.alCrear) pre.alCrear(r.proyecto);
      }).catch(function (e) { ok.disabled = false; fallo(e); });
    }
  }

  /* el último recurso, desde el ⋯ de la charla (lo normal es que el agente lo proponga solo): vincula la charla a un proyecto */
  function sumarCharla(a, sid, primero) {
    if (!sid) return;
    api().get('/api/proyectos').then(function (r) {
      var ps = r.proyectos || [];
      if (!ps.length) { App.aviso('Todavía no hay proyectos.'); return; }
      var ref = sid + ':' + a.id;
      var el = App.elegir({ forma: 'lista', valor: ps[0].slug, etiqueta: 'Proyecto', opciones: ps.map(function (p) { return { valor: p.slug, titulo: p.titulo, sub: p.objetivo || '' }; }) });
      var hj = App.hoja({ titulo: 'Sumar la charla a un proyecto', ancho: 460 });
      var ok = h('button.btn.primario', { onclick: function () {
        ok.disabled = true;
        var titulo = (primero || 'Charla').replace(/\s+/g, ' ').trim().slice(0, 80) + ' (' + a.nombre + ')';
        api().post('/api/proyectos/' + encodeURIComponent(el.valor()) + '/vinculos', { tipo: 'charla', ref: ref, titulo: titulo, nota: 'Se sumó una charla con ' + a.nombre + '.' }).then(function (x) {
          hj.cerrar(); datos = null;
          App.aviso('Sumada a «' + x.proyecto.titulo + '». ' + a.nombre + ' lo va a tener en cuenta.');
        }).catch(function (e) { ok.disabled = false; fallo(e); });
      } }, 'Sumar');
      App.add(hj.cuerpo, h('p.ayuda', a.nombre + ' va a saber que esta charla es de ese proyecto y va a anotar ahí los avances.'), el);
      App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    }).catch(fallo);
  }
  /* Elegir a qué proyecto va algo (una sugerencia de memoria, una cadena, una corrida): los que están en curso o el nombre
     de uno nuevo; si se escribe un nombre, manda. op: {sobre?: hoja sobre la que se apila, proyecto?: slug ya puesto,
     nuevo?: nombre ya sugerido, principal?: [texto si es uno en curso, texto si es nuevo]}. alElegir({proyecto: slug} |
     {nuevo: título}, título). No crea ni cambia nada: eso lo hace quien llama. */
  function pleg(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function elegirDestino(op, alElegir) {
    op = op || {};
    var txt = op.principal || ['Sumar', 'Crear'];
    var p = App.empujar(op.sobre, { titulo: 'A un proyecto', ancho: 520 });
    App.add(p.cuerpo, App.cargando());
    api().get('/api/proyectos').then(function (r) {
      var ps = r.proyectos || [];
      /* op.enCamino: títulos de proyectos que se van a crear en un momento (otra tarjeta ya lo pidió y corre su «Deshacer»):
         se ofrecen como uno más; elegirlo manda {nuevo: título}, que el servidor resuelve al mismo proyecto si ya se creó */
      var ya = {};
      ps.forEach(function (q) { ya[pleg(q.titulo)] = true; });
      var EN = 'nuevo:';
      (op.enCamino || []).forEach(function (t) { if (t && !ya[pleg(t)]) { ya[pleg(t)] = true; ps = [{ slug: EN + t, titulo: t, objetivo: 'Se crea al sumar la otra tarjeta' }].concat(ps); } });
      var nuevo = h('input.campo', { placeholder: 'Por ejemplo: Integrar Google Tasks', maxlength: 80, value: op.nuevo || '' });
      var enLista = op.nuevo ? ps.filter(function (q) { return pleg(q.titulo) === pleg(op.nuevo); })[0] : null;
      if (enLista) nuevo.value = '';
      var lista = ps.length ? App.elegir({ forma: 'lista', etiqueta: 'Proyecto', valor: enLista ? enLista.slug : op.proyecto && ps.some(function (q) { return q.slug === op.proyecto; }) ? op.proyecto : '',
        opciones: ps.map(function (q) { return { valor: q.slug, titulo: q.titulo, sub: q.objetivo || '' }; }), alCambiar: function () { nuevo.value = ''; pintar(); } }) : null;
      var ok = h('button.btn.primario', { type: 'button', onclick: function () {
        var d = destino();
        if (!d) return;
        var tit = d.nuevo || (ps.filter(function (q) { return q.slug === d.proyecto; })[0] || {}).titulo || d.proyecto;
        p.cerrar(); alElegir(d, tit);
      } });
      function destino() {
        var t = nuevo.value.replace(/\s+/g, ' ').trim();
        if (t) return { nuevo: t };
        var v = lista ? lista.valor() : '';
        if (v && v.indexOf(EN) === 0) return { nuevo: v.slice(EN.length) };
        return v ? { proyecto: v } : null;
      }
      function pintar() {
        var d = destino();
        ok.disabled = !d;
        ok.textContent = d && d.nuevo ? txt[1] : txt[0];
      }
      nuevo.addEventListener('input', function () { if (lista && nuevo.value.trim()) lista.poner(''); pintar(); });
      App.vaciar(p.cuerpo);
      App.add(p.cuerpo, App.grupoForm([].concat(
        lista ? [['Proyecto', lista, { ancho: true }]] : [],
        [[lista ? 'O uno nuevo' : 'Proyecto nuevo', nuevo, { ancho: true, opcional: !!lista,
          ayuda: op.ayuda || (ps.length ? 'Si escribís un nombre, se crea un proyecto con ese nombre.' : 'Todavía no hay proyectos: se crea uno con ese nombre.') }]])));
      App.add(p.pie, App.acciones([], [App.boton.principal(ok)]));
      pintar();
      if (!lista) setTimeout(function () { nuevo.focus(); }, 50);
    }).catch(function (e) { App.vaciar(p.cuerpo); App.add(p.cuerpo, App.avisoCaja('error', e.message)); });
  }
  /* Una corrida que ya existe (una cadena que arrancó sin proyecto) pasa a un proyecto: uno en curso o uno nuevo. */
  function sumarCorrida(c, alListo) {
    elegirDestino({}, function (d, tit) {
      var v = { tipo: 'corrida', ref: String(c.id), titulo: c.nombre };
      var pedidoV = d.nuevo ? api().post('/api/proyectos', { titulo: d.nuevo, vinculos: [v], nota: 'Nació con «' + c.nombre + '».' })
        : api().post('/api/proyectos/' + encodeURIComponent(d.proyecto) + '/vinculos', Object.assign({ nota: 'Se sumó «' + c.nombre + '».' }, v));
      pedidoV.then(function (r) {
        /* la etiqueta de esta corrida queda ya puesta: quien repinta enseguida (la corrida abierta) la ve sin esperar */
        var et = etiquetas.corrida || { mapa: {}, hasta: 0 };
        et.mapa[String(c.id)] = [{ slug: (r.proyecto || {}).slug || d.proyecto, titulo: (r.proyecto || {}).titulo || tit }];
        etiquetas.corrida = et; datos = null;
        App.aviso((d.nuevo ? 'Creado «' : 'Sumada a «') + ((r.proyecto && r.proyecto.titulo) || tit) + '». Lo que entregue cada paso va a su bitácora.');
        if (alListo) alListo(r.proyecto);
      }).catch(fallo);
    });
  }
  function alCerrarPanel() { pedido++; }

  return {
    abrir: abrir, verAsuntos: function () { plegado.asuntos = false; if (!enLista()) App.Nav.ir('#/trabajo/proyectos'); else if (datos) pintar(); },
    /* desde la franja de Trabajo: abre el proyecto y su «‹» vuelve a Trabajo */
    desdeTrabajo: function (slug) { desdeSlug = slug; App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(slug)); }, ver: ver, editar: editar, recargar: recargar, alCerrarPanel: alCerrarPanel, sumarCharla: sumarCharla, sumarCorrida: sumarCorrida, vinculado: vinculado, elegirDestino: elegirDestino, de: de,
    abierto: function () { return enProyecto() ? abierto : null; },
    ruta: function () { return enProyecto() && abierto ? '#/trabajo/proyectos/' + encodeURIComponent(abierto) : '#/trabajo/proyectos'; },
    lista: function () { return datos ? datos.proyectos || [] : null; },
    /* para que otros módulos sumen acciones: 'lista' (⋯ de la lista), 'vacio' (botón del vacío), 'arriba' (un aviso
       arriba de la lista), 'proyecto' (⋯ del proyecto, recibe el proyecto) y 'cuerpo' (la acción principal del proyecto) */
    sumar: function (donde, f) { extras[donde].push(f); },
    actual: function () { return actual; }, quien: quien, fechaCorta: fechaCorta, ESTADOS: ESTADOS
  };
})();
