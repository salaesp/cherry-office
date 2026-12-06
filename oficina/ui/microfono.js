/* Micrófono flotante de la secretaría (docs/plan-recados.md, U4; boceto en bocetos/secretaria/bandeja-y-microfono.html).
   Un botón abajo a la derecha, con su cara y «Hablale a <nombre> · Secretaría»: siempre le habla a quien atiende la
   secretaría, aunque haya otra charla abierta. Grabás, se transcribe en la compu y sale como mensaje en una charla nueva con
   ella; cuando lo entiende (responde), la app abre esa charla para seguir desde ahí. Sin secretaría no se muestra.
   En el celular la cara va al medio de la barra de abajo, del tamaño de un ícono (bocetos/movil/secretaria-y-hoy.html):
   tocarla abre la charla con ella y mantenerla apretada graba; grabando, tocarla manda. Grabando, la franja flota arriba de la barra.
   En el dock de la compu el gesto es el mismo (tocar abre la charla, mantener graba). */
window.App = window.App || {};
App.Microfono = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var raiz = null, estado = 'reposo', firma = '', grab = null, franja = null, tostada = null;

  function secretaria() {
    var sec = App.E && App.E.oficina && App.E.oficina.secretaria;
    return sec && sec.agente && App.agente ? App.agente(sec.agente) : null;
  }
  function cara(a) { return a ? App.retratoImg(a, 'mic-sec-cara', 64) : h('span.mic-sec-cara.sin-cara', '?'); }

  function montar(app) {
    if (raiz && raiz.isConnected) raiz.remove();
    raiz = h('div.mic-sec');
    app.appendChild(raiz);
    firma = '';
    pintar();
    if (App.on && !montar.escuchando) {
      montar.escuchando = true;
      App.on('actividad', function () { if (estado === 'reposo') pintar(); });
    }
  }

  function pintar(forzar) {
    if (!raiz) return;
    var a = secretaria();
    var f = estado + '|' + (a ? a.id + ':' + a.nombre + ':' + JSON.stringify(a.avatar || '') : '-') + '|' + !!tostada;
    if (!forzar && f === firma) return;
    firma = f;
    pintarDock(a);
    App.vaciar(raiz);
    if (tostada) raiz.appendChild(tostada);
    if (estado === 'grabando' && franja) { raiz.appendChild(h('div.mic-sec-grabando', cara(a), franja.el)); return; }
    if (!App.Grabadora.puede()) return;
    /* sin secretaría no flota nada: contratarla se ofrece en la Bandeja, en «Primeros pasos» (parte.js) */
    if (!a) return;
    raiz.appendChild(h('button.mic-sec-boton', { title: 'Hablale a ' + a.nombre + ' (secretaría)', 'aria-label': 'Hablale a ' + a.nombre + ', secretaría', onclick: grabar },
      cara(a), h('span.mic-sec-txt', h('b', 'Hablale a ' + a.nombre), h('small', 'Secretaría')), h('span.mic-sec-ico', App.Grabadora.icono())));
  }

  /* en la compu, el botón va en el medio del dock (nav.js slotSecretaria; dock.css esconde el flotante): un botón más,
     con el busto sin círculo en lugar del ícono y el nombre abajo; grabando, la flecha de mandar en la esquina. Grabando, la franja sigue flotando arriba del dock. */
  function pintarDock(a) {
    var slot = App.Nav && App.Nav.slotSecretaria ? App.Nav.slotSecretaria() : null;
    if (!slot) return;
    App.vaciar(slot);
    slot.classList.toggle('oculto', !a || !App.Grabadora.puede());
    if (!a || !App.Grabadora.puede()) return;
    if (App.movil) { slot.appendChild(botonBarra(a)); return; }
    slot.appendChild(h('button.riel-item.riel-sec-btn' + (estado === 'grabando' ? '.grabando' : ''), Object.assign(tocarOMantener(a), {
      type: 'button', title: 'Hablale a ' + a.nombre, 'data-globo': 'secretaria', 'aria-label': 'Abrir la charla con ' + a.nombre + ', secretaría' }),
      h('span.riel-sec-cara', cara(a), estado === 'grabando' ? h('span.riel-sec-mic', App.icono('flechaArriba')) : null), h('span', a.nombre)));
  }

  /* tocar abre la charla con la secretaría; mantener apretado (550 ms) empieza a grabar; grabando, tocar manda */
  function tocarOMantener(a) {
    var apretado = null, largo = false;
    function soltar() { clearTimeout(apretado); apretado = null; }
    return {
      onpointerdown: function () { largo = false; soltar(); if (estado === 'reposo') apretado = setTimeout(function () { largo = true; apretado = null; grabar(); }, 550); },
      onpointerup: soltar, onpointerleave: soltar, onpointercancel: soltar,
      oncontextmenu: function (ev) { ev.preventDefault(); },
      onclick: function () { if (largo) { largo = false; return; } if (estado === 'grabando') terminar(); else if (estado === 'reposo') App.Agente.abrir(a.id); }
    };
  }

  /* celular: un botón más de la barra, con la cara en lugar del ícono y el nombre (o el tiempo, grabando) abajo */
  var etiquetaBarra = null;
  function botonBarra(a) {
    var grabando = estado === 'grabando';
    etiquetaBarra = h('span', grabando ? App.Grabadora.tiempo(0) : a.nombre);
    var props = tocarOMantener(a);
    props.type = 'button';
    props.title = grabando ? 'Mandar el audio' : 'Abrir la charla con ' + a.nombre + ' · mantené apretado para grabarle';
    props['aria-label'] = grabando ? 'Mandar el audio a ' + a.nombre : 'Abrir la charla con ' + a.nombre + ', secretaría';
    return h('button.riel-item.riel-sec-item' + (grabando ? '.grabando' : ''), props,
      h('span.riel-sec-anillo', cara(a), grabando ? h('span.riel-sec-insignia', App.icono('flechaArriba')) : null),
      etiquetaBarra);
  }

  function grabar() {
    var a = secretaria();
    if (!a) { App.Ajustes.abrir('secretaria'); return; }
    if (estado !== 'reposo') return;
    grab = App.Grabadora.crear({ alTiempo: function (s) { if (franja) franja.tiempo(s); if (App.movil && etiquetaBarra && estado === 'grabando') etiquetaBarra.textContent = App.Grabadora.tiempo(s); }, alTope: terminar });
    franja = App.Grabadora.franja({ para: 'Para ' + a.nombre + ' · secretaría', grabacion: grab, alCancelar: cancelar, alMandar: terminar });
    grab.empezar().then(function () { estado = 'grabando'; pintar(true); }).catch(function (e) { grab = null; franja = null; App.aviso(e.message, true); });
  }
  function cancelar() {
    if (grab) grab.cancelar();
    grab = null; franja = null; estado = 'reposo'; pintar(true);
  }
  function terminar() {
    if (!grab) return;
    var a = secretaria(), wav = grab.terminar();
    grab = null;
    if (!wav || !a) { franja = null; estado = 'reposo'; pintar(true); if (!wav) App.aviso('El audio quedó vacío.', true); return; }
    franja.transcribiendo();
    App.Grabadora.transcribir(wav).then(function (texto) {
      franja = null; estado = 'reposo';
      var sid = App.Agente.hablarNueva(a.id, App.Grabadora.MARCA + texto, function (s) {
        avisar(null);
        App.Agente.abrirSesion(a.id, s);
      });
      avisar(h('div.mic-sec-tostada', { role: 'status' }, cara(a), h('span', 'Le llegó a ' + a.nombre),
        h('button', { onclick: function () { avisar(null); App.Agente.abrirSesion(a.id, sid); } }, 'Ver la charla')));
    }).catch(function (e) { franja = null; estado = 'reposo'; pintar(true); App.aviso(e.message, true); });
  }
  function avisar(el) { tostada = el; pintar(true); }

  return { montar: montar, grabar: grabar, repintar: function () { pintar(true); } };
})();
