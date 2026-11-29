/* Tareas programadas de toda la oficina: cómo se clasifican (corriendo, esperando tu permiso, con error, por hacer, en pausa,
   hechas), sus textos y sus filas con «Correr ahora», Editar, Pausar y Borrar. Las muestra la vista de Trabajo (trabajo.js),
   que junta tareas y flujos; acá queda además la insignia de Trabajo en la barra. Editar y crear reusan la hoja de la ficha
   del agente (App.Agente.editarTarea / nuevaTarea). */
window.App = window.App || {};
App.Tareas = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var vigia = null;         // insignia de la barra lateral

  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'trabajo'; }
  /* la vista vieja de Tareas ahora es Trabajo › Todo */
  function abrir() { App.Trabajo.abrir('todo'); }

  /* ---------------- clasificación ---------------- */
  function grupo(t) {
    var activa = t.activa !== false, unica = t.tipo === 'unica';
    if (t.corriendo) return 'corriendo';
    if (t.ultima && t.ultima.estado === 'esperando_permiso') return 'permiso';
    if (unica && t.hecha) return 'hechas';
    if (!activa) return 'pausa';
    if (t.ultima && t.ultima.estado === 'error' && !t.ultima.manual && (unica || !t.proxima)) return 'error';
    return 'proximas';
  }
  function instante(t) {
    var iso = t.proxima || t.cuando;
    var d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? d.getTime() : Infinity;
  }

  /* ---------------- textos ---------------- */
  var DIAS_CORTO = ['', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  function textoDias(dias) {
    var d = (dias || []).slice().sort().join(',');
    if (d === '1,2,3,4,5') return 'lun a vie';
    if (d === '1,2,3,4,5,6,7') return 'todos los días';
    if (d === '6,7') return 'fines de semana';
    return (dias || []).slice().sort().map(function (n) { return DIAS_CORTO[n]; }).join(', ');
  }
  function mismoDia(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  /* «hoy 08:00», «mañana 08:00», «jue 20 nov 08:00» (en la hora de esta compu) */
  function cuando(iso) {
    var d = iso ? new Date(iso) : null; if (!d || isNaN(d)) return '';
    var hoy = new Date(), man = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
    var hora = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    if (mismoDia(d, hoy)) return 'hoy ' + hora;
    if (mismoDia(d, man)) return 'mañana ' + hora;
    return d.toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hora;
  }
  /* « · Opus · Máximo» si la tarea tiene modelo o esfuerzo propios (pisan los del agente) */
  function textoIA(t) {
    var ia = t.ia || {}, p = [];
    if (ia.modelo) p.push(App.tituloModelo(ia.modelo));
    if (ia.esfuerzo) p.push(App.tituloEsfuerzo(ia.esfuerzo));
    return p.length ? ' · ' + p.join(' · ') : '';
  }
  function cadencia(t) { return t.tipo === 'unica' ? 'una sola vez' : (t.diasMes ? App.textoDiasMes(t.diasMes, t.meses) : textoDias(t.dias)) + ' · ' + t.hora; }

  function detalle(t, g) {
    switch (g) {
      case 'corriendo': return 'Trabajando en esto ahora';
      case 'permiso': return 'Frenó: necesita tu permiso para seguir';
      case 'error': return 'Falló ' + (t.ultima && t.ultima.inicio ? App.hace(t.ultima.inicio) : '') + (t.tipo === 'unica' ? ' · no se reintenta sola' : '');
      case 'hechas': return 'Hecha ' + (t.hecha ? App.hace(t.hecha) : '');
      case 'pausa': return 'En pausa · ' + cadencia(t);
      default:
        if (t.proxima) return cuando(t.proxima) + ' · ' + cadencia(t);
        if (t.tipo === 'unica') return 'Ya es la hora: se hace en cuanto se pueda';
        return 'Sin próxima corrida · ' + cadencia(t);
    }
  }

  /* ---------------- filas ---------------- */
  /* la marca de una tarea: el reloj (así se distingue de un flujo) con la cara de quien la hace en la esquina */
  function marcaTarea(ag) {
    return h('div.trab-tipo.tarea', App.icono('reloj'), ag ? App.retratoImg(ag, 'trab-tipo-cara', 48) : null);
  }
  /* celular: la tarea sola en su hoja (como desde la Bandeja); en la compu, la ficha del agente con la tarea destacada */
  function abrirFicha(t) {
    var ag = App.agente(t.agente); if (!ag) return;
    if (t.corriendo) { App.Agente.verCorriendo(t.id); return; }   // corriendo: su charla, en vivo
    if (App.tactil() || window.matchMedia('(max-width: 720px)').matches) App.Agente.verTarea(t.id); else App.Agente.abrir(t.agente, 'tareas', t.id);
  }
  function fichaDe(t) {
    if (App.tactil() || window.matchMedia('(max-width: 720px)').matches) App.Agente.verTarea(t.id); else App.Agente.abrir(t.agente, 'tareas', t.id);
  }
  function correr(t, alCambiar, boton) {
    var ag = App.agente(t.agente);
    if (boton) boton.disabled = true;
    api().post('/api/tareas/' + encodeURIComponent(t.id) + '/correr').then(function () {
      App.aviso((ag ? ag.nombre + ' se puso con' : 'Corriendo') + ' «' + t.nombre + '».');
      if (alCambiar) alCambiar();
      if (App.Actividad) setTimeout(App.Actividad.ya, 300);
    }).catch(function (e) { App.fallo(e); if (boton) boton.disabled = false; });
  }
  /* celular: la fila no tiene lugar para el botón principal (lo esconde el CSS) y «Correr ahora» va en el «⋯» */
  function angosto() { return App.movil || window.matchMedia('(max-width: 720px)').matches; }
  function textoCorrer(t, g) { return g === 'hechas' ? 'Hacer de nuevo' : (t.tipo === 'unica' ? 'Hacer ahora' : 'Correr ahora'); }
  /* lo que se puede hacer con una tarea (el «⋯» de su fila y lo que se abre al tocarla en la agenda).
     `conCorrer`: suma «Correr ahora» arriba de todo (la fila ya lo tiene como botón) */
  function acciones(t, g, alCambiar, conCorrer) {
    var cargar = function () { if (alCambiar) alCambiar(); };
    var ag = App.agente(t.agente), activa = t.activa !== false;
    var mas = [];
    if (conCorrer && g !== 'corriendo' && g !== 'permiso') mas.push({ texto: textoCorrer(t, g), icono: 'enviar', accion: function () { correr(t, alCambiar); } });
    if (g === 'corriendo' && ag) mas.push({ texto: 'Mirar en vivo', icono: 'charla', accion: function () { App.Agente.verCorriendo(t.id); } });
    if (conCorrer && g === 'permiso' && ag) mas.push({ texto: 'Revisar el permiso', icono: 'escudo', accion: function () { abrirFicha(t); } });
    if (ag) mas.push({ texto: 'Editar…', icono: 'lapiz', accion: function () { App.Agente.editarTarea(t, cargar); } });
    if (ag) mas.push({ texto: 'Ver en la ficha de ' + ag.nombre, icono: 'personas', accion: function () { fichaDe(t); } });
    if (g !== 'hechas') mas.push({ texto: activa ? 'Pausar' : 'Reanudar', icono: 'reloj', accion: function () {
      api().patch('/api/tareas/' + encodeURIComponent(t.id), { activa: !activa }).then(function () {
        App.aviso(activa ? 'Tarea en pausa.' : 'Tarea reanudada.'); cargar();
      }).catch(App.fallo);
    } });
    mas.push('-');
    mas.push({ texto: 'Borrar…', icono: 'papelera', peligro: true, accion: function () {
      App.confirmar('¿Borrar «' + t.nombre + '»?', 'Deja de correr y se borra su historial de ejecuciones. Las conversaciones que ya generó quedan en el chat' + (ag ? ' de ' + ag.nombre : '') + '.', 'Borrar', true).then(function (si) {
        if (!si) return;
        api().del('/api/tareas/' + encodeURIComponent(t.id)).then(function () { App.aviso('Tarea borrada.'); cargar(); }).catch(App.fallo);
      });
    } });
    return mas;
  }
  function insigniaEstado(g) {
    return g === 'corriendo' ? h('span.insignia.aviso', h('span.giro'), 'Corriendo')
      : g === 'permiso' ? h('span.insignia.aviso', 'Tu permiso')
      : g === 'error' ? h('span.insignia.error', 'Con error')
      : g === 'pausa' ? h('span.insignia', 'En pausa') : null;
  }
  /* misma forma que las de la ficha: marca · nombre · bajada · estado · UN botón principal · «⋯» */
  function fila(t, g, alCambiar) {
    var ag = App.agente(t.agente);
    var principal = null;
    if (g !== 'corriendo' && g !== 'permiso') {
      principal = h('button.btn.chico', { title: t.tipo === 'unica' ? 'Hacerla ahora' : 'Correrla ahora, fuera de horario', onclick: function () { correr(t, alCambiar, principal); } }, textoCorrer(t, g));
    } else if (ag) {
      principal = h('button.btn.chico' + (g === 'corriendo' ? '.primario' : ''), { onclick: function () { abrirFicha(t); } }, g === 'permiso' ? 'Revisar' : 'Mirar en vivo');
    }
    var el = App.filaDecision({ marca: marcaTarea(ag), titulo: t.nombre, clase: 'tarea-fila', alTocar: ag ? function () { abrirFicha(t); } : null,
      sub: (ag ? ag.nombre : App.humano.quien(t.agente)) + ' · ' + detalle(t, g) + textoIA(t), estado: insigniaEstado(g), principal: principal, mas: acciones(t, g, alCambiar, angosto()) });
    if (g === 'pausa' || g === 'hechas') el.style.opacity = 0.75;
    return el;
  }

  /* «Nueva tarea»: la hoja elige el agente arriba, con sus caras (si hay uno solo, ya viene elegido).
     `pre`: {fecha, hora} si se tocó una hora libre de la agenda */
  function nueva(pre, listo) {
    var ags = (App.E.oficina && App.E.oficina.agentes) || [];
    if (!ags.length) { App.aviso('Primero contratá un agente.', true); return; }
    App.Agente.nuevaTarea(ags.length === 1 ? ags[0].id : null, pre || {}, listo);
  }

  /* ---------------- insignia de Trabajo en la barra lateral ----------------
     Suma las tareas trabadas (permiso o error) y las corridas de flujos que te esperan o se trabaron (las cuenta flujos.js) */
  var ultTareas = { traba: 0, corre: 0 }, tocanFlujos = 0;
  function insignia(ts) {
    ultTareas.corre = ts.filter(function (t) { return t.corriendo; }).length;
    ultTareas.traba = ts.filter(function (t) { var g = grupo(t); return g === 'permiso' || g === 'error'; }).length;
    pintarInsignia();
  }
  function flujosTocan(n) { tocanFlujos = n | 0; pintarInsignia(); }
  function pintarInsignia() {
    var b = App.dom && App.dom.navTar; if (!b) return;
    var traba = ultTareas.traba + tocanFlujos, corre = ultTareas.corre;
    b.className = 'insignia' + (traba ? ' aviso' : corre ? ' info' : ' oculto');
    b.textContent = traba ? String(traba) : corre ? 'Corriendo' : '';
    b.title = traba ? plural(traba, 'cosa te espera', 'cosas te esperan') + ' en Trabajo' : '';
  }
  /* cada 30 s, aunque Trabajo esté cerrado (si está abierto, la insignia la pone trabajo.js al cargar) */
  function vigilar() {
    clearTimeout(vigia);
    vigia = setTimeout(function tic() {
      if (!abiertoPanel()) api().get('/api/tareas').then(function (r) { insignia(r.tareas || []); }).catch(function () {});
      vigia = setTimeout(tic, 30000);
    }, abiertoPanel() ? 30000 : 0);
  }

  return { abrir: abrir, vigilar: vigilar, insignia: insignia, flujosTocan: flujosTocan, grupo: grupo, instante: instante,
    detalle: detalle, cadencia: cadencia, cuando: cuando, fila: fila, marca: marcaTarea, nueva: nueva, acciones: acciones, insigniaEstado: insigniaEstado, abrirFicha: abrirFicha };
})();
