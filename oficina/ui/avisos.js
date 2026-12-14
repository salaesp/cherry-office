/* «Te necesita»: avisos que llegan con /api/actividad. Se avisan en la lista de la Bandeja y su número en el riel, menos
   las respuestas de charla: esas son «sin leer» en Equipo (marcarLateral). En la oficina, solo la señal sobre el lugar (el faro sobre el agente, «Te esperan»
   sobre la sala de reuniones). Tecla N para ir al siguiente, insignia del Dock (app nativa). Los de tipo reunión y propuestas se calculan en el
   servidor y desaparecen solos al resolverse (la reunión, también al abrirla); los demás se marcan como vistos al abrirlos. */
window.App = window.App || {};
App.Avisos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var lista = [], indice = 0, banner = null, firma = '';
  /* los de tipo espera (entre agentes) también se calculan en el servidor: «visto» solo los apaga como aviso */
  var TITULO = { respuesta: ' te respondió', error: ' no pudo responder', tarea: ' terminó una tarea', permiso: ' necesita tu permiso' };

  function nombre(a) { var ag = a.agente && App.agente(a.agente); return ag ? ag.nombre : ''; }
  function titulo(a) {
    if (a.tipo === 'reunion') return 'Reunión esperándote';
    if (a.tipo === 'propuestas') return 'Propuesta de cambio en un documento';
    if (a.tipo === 'skill') return (nombre(a) || 'Un agente') + ' propone una skill';
    if (a.tipo === 'pendiente') return 'Pendientes para vos';
    if (a.tipo === 'flujo') return 'Te toca en un flujo';
    if (a.tipo === 'proyecto') return (nombre(a) || 'Un agente') + ' propone algo de un proyecto';
    if (a.tipo === 'charla') return (nombre(a) || 'Un agente') + ': novedades de lo que pasó';
    /* lo de quien usa la vista simple (cuidado.ts): la primera línea es el título */
    if (a.tipo === 'cuidado') return String(a.texto || '').split('\n')[0];
    if (a.tipo === 'espera') {
      var m = /espera a ([^«(.]+?)\s*(?:\(|«|hace\b|\.|$)/.exec(a.texto || '');
      return (nombre(a) || 'Un agente') + ' espera' + (m ? ' a ' + m[1] : ' una entrega');
    }
    return (nombre(a) || 'Un agente') + (TITULO[a.tipo] || '');
  }
  function guardado(a) { return /^a\d+$/.test(a.id) || /^flujo:/.test(a.id); }

  /* con el panel de ese agente (o de esa reunión) abierto, ya se está viendo: se marca solo. Una respuesta, solo si es en
     la charla que tenés abierta: si respondió en otra, queda sin leer (el punto en esa charla de la lista) */
  function filtrar(avs) {
    var abierto = App.Agente && App.Agente.actual && App.Agente.actual();
    var panel = App.modoDerecho && App.modoDerecho() === 'agente';
    var reunion = App.Reunion && App.Reunion.abierta && App.Reunion.abierta();
    var alLado = App.Agente && App.Agente.hiloAlLado && App.Agente.hiloAlLado();   // Hablar en hilos: el hilo abierto al costado
    return avs.filter(function (a) {
      if (alLado && a.tipo === 'respuesta' && a.agente === alLado.agente && String(a.ref || '') === alLado.sid && guardado(a)) {
        App.api.post('/api/avisos/visto', { id: a.id }).catch(function () {}); return false;
      }
      if (reunion && a.tipo === 'reunion' && a.ref === reunion) { App.api.post('/api/avisos/visto', { id: a.id }).catch(function () {}); return false; }
      if (panel && abierto && a.agente === abierto && guardado(a) && (a.tipo === 'respuesta' || a.tipo === 'error')
        && !(a.tipo === 'respuesta' && a.ref && App.Agente.sesion && a.ref !== App.Agente.sesion(abierto))) { visto({ agente: abierto }); return false; }
      return true;
    });
  }

  function aplicar(avs) {
    var f = JSON.stringify((avs || []).map(function (a) { return a.id + a.texto; }));
    lista = filtrar(avs || []);
    if (f === firma && banner) { pintarBanner(); return; }   // solo se refresca el «hace X min»
    firma = f;
    if (indice >= lista.length) indice = 0;
    var faros = {};
    lista.forEach(function (a) { if (a.agente) faros[a.agente] = a.tipo; });
    if (App.Oficina && App.Oficina.faros) App.Oficina.faros(faros);
    if (App.Oficina && App.Oficina.salaEspera) App.Oficina.salaEspera(lista.some(function (a) { return a.tipo === 'reunion'; }));
    if (App.Entregables && App.Entregables.contador) App.Entregables.contador();   // el número de la Bandeja los suma
    insignia();
    marcarLateral();
    pintarBanner();
  }

  /* el número del ícono de la app (Dock de macOS): el mismo de la Bandeja y Hoy (parte.js cuantos) */
  function insignia() {
    var n = App.Parte && App.Parte.cuantos ? App.Parte.cuantos() : lista.length;
    if (App.nativo && App.nativo.insignia) App.nativo.insignia(n);
  }

  /* en la lista del equipo, «sin leer»: quien te respondió (o no pudo responder) y no lo viste. nav.js ladoPersona pinta el
     punto a la derecha de la fila; app.js ordenarEquipo la sube en su departamento y prende el puntito del botón Equipo */
  var SIN_LEER = { respuesta: true, error: true };
  function marcarLateral() {
    var eq = App.dom && App.dom.equipo; if (!eq) return;
    var sinLeer = {};
    lista.forEach(function (a) { if (a.agente && SIN_LEER[a.tipo]) sinLeer[a.agente] = true; });
    eq.querySelectorAll('.persona[data-id]').forEach(function (el) {
      el.classList.toggle('con-aviso', !!sinLeer[el.getAttribute('data-id')]);
      if (App.Nav && App.Nav.ladoPersona) App.Nav.ladoPersona(el);
    });
    if (App.ordenarEquipo) App.ordenarEquipo();
    /* y en la lista de charlas de la persona abierta, el punto va en la charla que respondió */
    if (App.Agente && App.Agente.repintarLado) App.Agente.repintarLado('charlas');
    /* y en Hablar con hilos, el número de «Hilos» y el punto de cada hilo */
    if (App.Agente && App.Agente.alCambiarNuevos) App.Agente.alCambiarNuevos();
  }
  /* la charla de `agente` que te respondió y no viste: {sid, t (ms)} o null */
  function charlaSinLeer(agente) {
    var a = lista.filter(function (x) { return x.tipo === 'respuesta' && x.agente === agente && x.ref; })[0];
    return a ? { sid: String(a.ref), t: (a.creado || 0) * 1000 } : null;
  }

  /* El banner sobre la oficina se fue: lo que te necesita está en la Bandeja (y su número en el riel). Queda la función
     para no romper a quien la llama; solo limpia un banner viejo si quedó montado. */
  function pintarBanner() { if (banner) { banner.remove(); banner = null; } }

  function visto(d) {
    lista = lista.filter(function (a) { return d.id ? a.id !== d.id : !(d.agente && a.agente === d.agente && guardado(a)); });
    firma = '';
    aplicar(lista);
    return App.api.post('/api/avisos/visto', d).catch(function () {});
  }

  function abrir(id) {
    if (/^e\d+$/.test(id || '')) { if (App.Entregables) App.Entregables.abrir(+id.slice(1)); return; }   // notificación «te entregó»
    var a = lista.filter(function (x) { return x.id === id; })[0];
    if (!a) {  // desde una notificación: puede no estar en la lista todavía
      return App.api.get('/api/avisos').then(function (r) { lista = r.avisos || []; var b = lista.filter(function (x) { return x.id === id; })[0]; if (b) abrir(id); });
    }
    if (a.tipo === 'reunion') { if (a.ref && App.Reunion.ver) App.Reunion.ver(a.ref); else App.Reunion.abrir(); if (App.Oficina.enfocarLugar) App.Oficina.enfocarLugar('reunion'); return; }
    // un documento contradice lo anotado: la propuesta del bibliotecario espera en Bandeja › Para la memoria
    if (a.tipo === 'propuestas') { if (App.ParaLaMemoria) App.ParaLaMemoria.abrir(); else App.Biblioteca.abrir(); return; }
    if (a.tipo === 'skill') { if (App.SkillsPropias) App.SkillsPropias.revisar(a.agente, a.ref); return; }
    if (a.tipo === 'flujo') { visto({ id: a.id }); if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(a.ref); return; }
    if (a.tipo === 'espera') { visto({ id: a.id }); if (App.Parte && App.Parte.abrirEspera) App.Parte.abrirEspera(a.ref); return; }
    if (a.tipo === 'charla' || a.tipo === 'proyecto') { visto({ id: a.id }); if (a.agente && a.ref && App.Agente.abrirSesion) App.Agente.abrirSesion(a.agente, a.ref); return; }
    if (a.tipo === 'pendiente') { visto({ id: a.id }); if (App.Reunion.ver && a.ref) App.Reunion.ver(a.ref); else App.Reunion.abrir(); return; }
    /* cuidado: abre «Marta hoy». Lo que contestó ya se leyó al abrirlo; «no dio señales» queda hasta «Ya hablé con ella» o que dé señales */
    if (a.tipo === 'cuidado') { if (/^respuesta:/.test(a.ref || '')) visto({ id: a.id }); if (App.Cuidado) App.Cuidado.abrir(); return; }
    /* «te respondió»: la charla donde respondió (no la que tenías abierta con esa persona) */
    if (a.tipo === 'respuesta' && a.ref && a.agente && App.agente(a.agente) && App.Agente.abrirSesion) {
      App.Agente.abrirSesion(a.agente, a.ref);
      if (App.Oficina.enfocarAgente) App.Oficina.enfocarAgente(a.agente);
      visto({ agente: a.agente });
      return;
    }
    if (a.agente && App.agente(a.agente)) {
      App.Agente.abrir(a.agente, 'chat');
      if (App.Oficina.enfocarAgente) App.Oficina.enfocarAgente(a.agente);
      visto({ agente: a.agente });
    } else visto({ id: a.id });
  }

  function siguiente() {
    if (!lista.length) {
      if (App.Entregables && App.Entregables.siguiente()) return;
      App.aviso('Todo al día.'); return;
    }
    indice = (indice + 1) % lista.length;
    var a = lista[indice];
    if (a.agente && App.Oficina.enfocarAgente) App.Oficina.enfocarAgente(a.agente);
    else if (a.tipo === 'reunion' && App.Oficina.enfocarLugar) App.Oficina.enfocarLugar('reunion');
    pintarBanner();
  }

  /* N: siguiente pendiente (si no estás escribiendo ni hay una hoja abierta) */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'n' && e.key !== 'N') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (App.hojaAbierta && App.hojaAbierta()) return;
    e.preventDefault();
    if (lista.length === 1) abrir(lista[0].id); else siguiente();
  });

  if (App.on) App.on('actividad', function (r) { aplicar(r.avisos || []); });

  return { abrir: abrir, siguiente: siguiente, insignia: insignia, titulo: titulo, marcarEquipo: marcarLateral, vistoAgente: function (id) { return visto({ agente: id }); }, charlaSinLeer: charlaSinLeer,
    /* Hablar en hilos: abriste ese hilo, ya lo viste */
    vistoCharla: function (agente, sid) {
      lista.filter(function (a) { return a.tipo === 'respuesta' && a.agente === agente && String(a.ref || '') === sid && guardado(a); })
        .forEach(function (a) { visto({ id: a.id }); });
    },
    // si el aviso todavía no llegó, lo apaga filtrar() cuando llegue (el panel sigue abierto)
    vistoReunion: function (id) { if (lista.some(function (a) { return a.id === 'reunion:' + id; })) visto({ id: 'reunion:' + id }); },
    lista: function () { return lista; } };
})();
