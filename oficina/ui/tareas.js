/* Tareas programadas de toda la oficina: cómo se clasifican (corriendo, esperando tu permiso, con error, por hacer, en pausa,
   hechas), sus textos y sus filas (App.fila: quién · cuándo corre la próxima vez, «Correr ahora» y lo demás en «⋯»), más
   los renglones de sus corridas (cada uno abre su charla; los usa la ficha del agente). Las muestra la vista de Trabajo (trabajo.js),
   que junta tareas y flujos; acá queda además la insignia de Trabajo en la barra. Tocar una tarea abre su ficha
   (App.Agente.verTarea); editar y crear abren su formulario, también en el panel (App.Agente.editarTarea / nuevaTarea). */
window.App = window.App || {};
App.Tareas = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var vigia = null;         // insignia de la barra lateral

  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'trabajo'; }
  /* la vista vieja de Tareas ahora es Trabajo › Tareas */
  function abrir() { App.Trabajo.abrir('tareas'); }

  /* ---------------- clasificación ---------------- */
  function grupo(t) {
    var activa = t.activa !== false, unica = t.tipo === 'unica' || t.tipo === 'espera';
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
    var hora = App.hora(d);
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
  /* la que espera: «Espera: <qué>» (lo que la distingue) */
  function esperaTxt(t) { return t.espera ? (t.espera.repite ? 'cada vez: ' : '') + t.espera.que : ''; }
  function vigiaTxt(t) {
    var e = t.espera || {}, ag = App.agente(t.agente);
    return 'la vigila ' + App.textoVigia(t.vigilaAhora || e.vigila, e.cada, ag ? ag.nombre : null) + App.textoFinEspera(e) + (App.textoVeces(e) ? ' · ' + App.textoVeces(e) : '');
  }
  function cadencia(t) { return t.tipo === 'espera' ? 'cuando pase: ' + esperaTxt(t) : t.tipo === 'unica' ? 'una sola vez' : (t.diasMes ? App.textoDiasMes(t.diasMes, t.meses) + ' · ' + App.hora(t.hora) : t.cadaHoras ? textoDias(t.dias) + ' · ' + App.textoPorHoras(t) : textoDias(t.dias) + ' · ' + App.hora(t.hora)); }

  function detalle(t, g) {
    if (t.tipo === 'espera' && (g === 'proximas' || g === 'pausa')) {
      var e = t.espera || {};
      if (e.vencio) return 'Dejó de esperar el ' + App.textoDiaCorto(e.hasta) + ': no pasó';
      if (e.ocurrio && !t.hecha) return 'Ya pasó: arranca en cuanto se pueda';
      return (g === 'pausa' ? 'En pausa · ' : 'Esperando · ') + vigiaTxt(t);
    }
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

  /* ---------------- corridas: su charla a un toque (bocetos/charla-de-tarea.html) ---------------- */
  /* lo que respondió (o el error) en un renglón, sin marcas de markdown; `resumen` ya viene así de /api/tareas */
  function resumenDe(e) {
    if (e.resumen != null) return e.resumen;
    return String((e.estado === 'error' ? e.error : e.resultado) || '').replace(/[*#`|>_]/g, '').replace(/\s+/g, ' ').trim();
  }
  /* lo que importa de una corrida: corriendo, su charla en vivo; frenada por un permiso, el pedido; si no, su charla.
     `antes`: lo que hay que hacer antes de ir (p. ej. cerrar la hoja de la tarea) */
  function irACorrida(agente, e, tid, antes) {
    if (antes) antes();
    if (e.estado === 'esperando_permiso') { App.Nav.ir('#/bandeja/permisos'); return; }
    if (e.estado === 'corriendo' && tid) { App.Agente.verCorriendo(tid); return; }
    if (e.sid) App.Agente.abrirSesion(agente, e.sid);
  }
  function sePuedeIr(e) { return !!e.sid || e.estado === 'esperando_permiso'; }
  function textoIr(e) { return e.estado === 'esperando_permiso' ? 'Ver el pedido de permiso' : e.estado === 'corriendo' ? 'Mirarla en vivo' : 'Abrir la charla de esta corrida'; }
  /* una corrida como fila compacta (App.fila, va en una caja o debajo de su tarea): cuándo · el comienzo de lo que respondió
     y, a la derecha, la insignia si no salió bien (o sigue) o la flecha si solo se abre. Toda la fila abre su charla.
     op: {tid, antes, unica (para «a mano» o «prueba»)} */
  function renglonCorrida(agente, e, op) {
    op = op || {};
    var res = e.estado === 'esperando_permiso' ? 'Frenó: necesita tu permiso' : e.estado === 'corriendo' ? 'Trabajando…' : (resumenDe(e) || '(sin respuesta)');
    var costo = typeof e.costo === 'number' && e.costo > 0 ? ' · ≈ US$ ' + e.costo.toFixed(2) : '';
    var puede = sePuedeIr(e);
    return App.fila({ cmp: true, clase: 'corr-fila', titulo: cuando(e.inicio) + (e.manual ? (op.unica ? ' · a mano' : ' · prueba') : ''), sub: res,
      estado: e.estado === 'ok' ? null : App.estado(e.estado === 'error' ? 'fallo' : e.estado),
      title: (puede ? textoIr(e) : res) + costo,
      alTocar: puede ? function () { irACorrida(agente, e, op.tid, op.antes); } : null });
  }
  /* ---------------- filas ---------------- */
  /* abrir una tarea: su ficha, una página en el panel (App.Agente.verTarea), en la compu y en el celular.
     Corriendo, su charla en vivo. La ficha del agente con la tarea destacada queda en «⋯» (verEnFicha). */
  function verEnFicha(t) { App.Agente.abrir(t.agente, 'tareas', t.id); }
  function abrirFicha(t) {
    if (!App.agente(t.agente)) return;
    if (t.corriendo) { App.Agente.verCorriendo(t.id); return; }
    App.Agente.verTarea(t.id);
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
  function textoCorrer(t, g) { return g === 'hechas' ? 'Hacer de nuevo' : t.tipo === 'espera' ? 'Hacer sin esperar' : (t.tipo === 'unica' ? 'Hacer ahora' : 'Correr ahora'); }
  /* «¿Ya pasó?»: una revisión del agente ya, sin esperar a la próxima (solo mientras espera) */
  function revisarYa(t, alCambiar) {
    api().post('/api/tareas/' + encodeURIComponent(t.id) + '/revisar').then(function () {
      App.aviso('Se fija si ya pasó. Si pasó, la tarea arranca sola.');
      if (alCambiar) setTimeout(alCambiar, 300);
    }).catch(App.fallo);
  }
  function esperando(t) { var e = t.espera || {}; return t.tipo === 'espera' && t.activa !== false && !t.hecha && !e.ocurrio && !e.vencio; }
  /* lo que se puede hacer con una tarea (el «⋯» de su fila y lo que se abre al tocarla en la agenda).
     `conCorrer`: suma «Correr ahora» arriba de todo; 'angosto': solo en el celular (en la compu la fila ya lo tiene como botón) */
  function acciones(t, g, alCambiar, conCorrer) {
    var cargar = function () { if (alCambiar) alCambiar(); };
    var ag = App.agente(t.agente), activa = t.activa !== false;
    var mas = [];
    if (conCorrer && g !== 'corriendo' && g !== 'permiso') mas.push({ texto: textoCorrer(t, g), icono: 'enviar', soloAngosto: conCorrer === 'angosto', accion: function () { correr(t, alCambiar); } });
    if (ag && esperando(t) && !t.revisando && g !== 'corriendo') mas.push({ texto: '¿Ya pasó? Revisar ahora', icono: 'buscar', nota: t.revision ? 'última: ' + App.hace(t.revision.inicio) : '', accion: function () { revisarYa(t, alCambiar); } });
    if (g === 'corriendo' && ag) mas.push({ texto: 'Mirar en vivo', icono: 'charla', accion: function () { App.Agente.verCorriendo(t.id); } });
    if (conCorrer && g === 'permiso' && ag) mas.push({ texto: 'Revisar el permiso', icono: 'escudo', accion: function () { abrirFicha(t); } });
    /* sus charlas: la de la última corrida y todas las corridas (la hoja de la tarea) */
    var u = t.ultima;
    if (ag && u && u.sid && g !== 'corriendo' && u.estado !== 'corriendo') mas.push({ texto: 'Ver la última charla', icono: 'charla', nota: cuando(u.inicio), accion: function () { irACorrida(t.agente, u, t.id); } });
    if (ag && t.corridas > 0) mas.push({ texto: 'Todas las corridas…', icono: 'reloj', nota: String(t.corridas), accion: function () { App.Agente.verTarea(t.id); } });
    if (mas.length) mas.push('-');
    if (ag) mas.push({ texto: 'Editar…', icono: 'lapiz', accion: function () { App.Agente.editarTarea(t, cargar); } });
    if (ag) mas.push({ texto: 'Ver en la ficha de ' + ag.nombre, icono: 'personas', accion: function () { verEnFicha(t); } });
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
  /* el estado de una tarea, con las cinco palabras (App.estado); las que esperan su hora no llevan insignia */
  var CLAVE_GRUPO = { corriendo: 'trabajando', permiso: 'te_espera', error: 'fallo', pausa: 'en_pausa', hechas: 'listo' };
  function insigniaEstado(g) { return CLAVE_GRUPO[g] ? App.estado(CLAVE_GRUPO[g]) : null; }
  /* cuándo, en pocas palabras: la próxima vez que corre (o qué le pasó); la recurrencia entera se ve al abrirla */
  function cuandoCorto(t, g) {
    switch (g) {
      case 'permiso': return 'frenó: necesita tu permiso';
      case 'error': return 'falló' + (t.ultima && t.ultima.inicio ? ' ' + App.hace(t.ultima.inicio) : '');
      case 'hechas': return 'hecha' + (t.hecha ? ' ' + App.hace(t.hecha) : '');
      case 'pausa': return t.tipo === 'espera' && t.espera && t.espera.vencio ? 'dejó de esperar' : '';
      case 'corriendo': return t.proxima && t.tipo !== 'unica' ? 'después, ' + cuando(t.proxima) : '';
      default:
        if (t.tipo === 'espera') {
          var e = t.espera || {};
          if (e.vencio) return 'dejó de esperar';
          if (e.ocurrio) return 'ya pasó: arranca enseguida';
          return t.revisando ? 'se fija si ya pasó' : 'espera: ' + esperaTxt(t);
        }
        if (t.proxima) return cuando(t.proxima);
        return t.tipo === 'unica' ? 'ya es la hora: se hace en cuanto se pueda' : 'sin próxima corrida';
    }
  }
  /* la fila de una tarea (App.fila): quién · cuándo corre la próxima vez y, a la derecha, una sola cosa: el estado si hay
     algo para saber o «Correr ahora» (en el celular, en el «⋯»). op: {compacta?: la columna de la agenda (sin botón),
     espera?: en «Te esperan» (el botón de lo que hay que hacer, sin insignia), relleno?: ese botón, relleno} */
  function fila(t, g, alCambiar, op) {
    op = op || {};
    var ag = App.agente(t.agente);
    var quien = ag ? ag.nombre : App.humano.quien(t.agente), cu = cuandoCorto(t, g);
    var principal = null, estado = null, correrEnMas = true;
    if (op.espera) {
      if (g === 'permiso' && ag) principal = h('button.btn.chico' + (op.relleno ? '.primario' : ''), { onclick: function () { abrirFicha(t); } }, 'Revisar');
      else if (g !== 'permiso') { principal = h('button.btn.chico' + (op.relleno ? '.primario' : ''), { onclick: function () { correr(t, alCambiar, principal); } }, textoCorrer(t, g)); correrEnMas = false; }
    } else {
      estado = insigniaEstado(g);
      /* la que espera no lleva «Hacer sin esperar» a la vista (queda en «⋯»): lo normal es dejarla esperar */
      if (!estado && !op.compacta && g === 'proximas' && t.tipo !== 'espera') {
        principal = h('button.btn.chico.solo-ancho', { title: t.tipo === 'espera' ? 'Hacerla ahora, sin esperar' : t.tipo === 'unica' ? 'Hacerla ahora' : 'Correrla ahora, fuera de horario', onclick: function () { correr(t, alCambiar, principal); } }, textoCorrer(t, g));
        correrEnMas = 'angosto';
      }
    }
    return App.fila({ marca: ag || 'reloj', titulo: t.nombre, sub: quien + (cu ? ' · ' + cu : ''), title: t.nombre + ' · ' + cadencia(t),
      estado: estado, principal: principal, mas: acciones(t, g, alCambiar, correrEnMas),
      notaMas: (t.tipo === 'espera' ? (t.espera && t.espera.repite ? 'Cada vez que pase: ' + t.espera.que : 'Cuando pase: ' + esperaTxt(t)) : t.tipo === 'unica' ? 'Una sola vez' : 'Se repite: ' + cadencia(t)) + textoIA(t),
      alTocar: ag ? function () { abrirFicha(t); } : null, clase: 'tarea-fila' });
  }

  /* «Nueva tarea»: el formulario elige el agente arriba, con sus caras (si hay uno solo, ya viene elegido).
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
    detalle: detalle, cadencia: cadencia, cuando: cuando, fila: fila, nueva: nueva, acciones: acciones,
    renglonCorrida: renglonCorrida };
})();
