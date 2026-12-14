/* El lado de la ventana grande de la isla de la app de escritorio (desktop/src/isla.ts, oficina/isla.html).
   La isla no tiene charla propia: lo que le pedís, por escrito o por voz, va a Hablar, en esta ventana (aunque esté escondida).
   Así es la misma charla, con todo lo que se ve en ella (fotos, mails para mandar, opciones, encargos).
   - orden(o), que llega de la isla (main.ts lo ejecuta acá):
       mandar {texto}: lo escribe en Hablar y lo manda.
       llamar: arranca la conversación de voz de Hablar (conversacion.js). terminar / interrumpir: la manejan.
       mirar {si}: empezar o dejar de mandarle a la isla lo que se ve en la charla. Dejar de mirar es «Nueva charla» en la isla:
         lo próximo que llegue desde la isla arranca un tema nuevo en Hablar.
       clic {id}: tocar acá el botón que se tocó en la copia de la isla.
   - A la isla le llega (por main.ts): {tipo:'llamada', estado, texto?, nivel?, interrumpible?} y {tipo:'espejo', html}.
   El espejo son los últimos mensajes de la charla de Hablar, tal cual se ven, sin lo que no se puede copiar (visores, videos):
   cada botón lleva un data-isla-clic para que tocarlo en la isla lo toque acá. */
window.App = window.App || {};
App.IslaPuente = (function () {
  'use strict';
  var puente = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hq;
  if (!puente || !window.oficinaApp) return null;   // solo en la app de escritorio

  var ULTIMOS = 8;            // mensajes de la charla que van a la isla
  var TOPE = 400000;          // bytes del espejo, como mucho
  var mirando = false, obs = null, reloj = 0, firma = '', nClic = 0, enLlamada = false;
  /* desde dónde copiar: lo último que había en la charla cuando le hablaste desde la isla (lo de antes no va), y cuántos
     mensajes había, por si la charla se volvió a dibujar y ese nodo ya no está. Se olvida al cerrar la charla en la isla. */
  var desde = null, desdeN = 0, marcado = false;
  /* «Nueva charla» en la isla (llega como mirar {si:false}): lo próximo que le pidas desde la isla arranca un tema nuevo en
     Hablar, como «Empezar un tema nuevo» del «⋯», sin esperar la pausa de media hora. La de antes queda arriba. */
  var nuevaPend = false;
  function temaNuevo() {
    if (!nuevaPend) return Promise.resolve();
    nuevaPend = false;
    var sec = App.secretaria && App.secretaria();
    if (!sec || !App.Agente || !App.Agente.nueva) return Promise.resolve();
    App.Agente.nueva(sec.id);
    // Hablar se vuelve a dibujar: se espera a que esté su campo de nuevo
    return new Promise(function (ok) { setTimeout(ok, 150); }).then(irAHablar);
  }
  function marcar() {
    if (mirando && marcado) return;   // ya hablaban: sigue la misma
    marcado = true;
    var l = listaHablar(), hs = l ? hijos(l) : [];
    desde = hs.length ? hs[hs.length - 1] : null;
    desdeN = hs.length;
  }
  function hijos(l) { return Array.prototype.slice.call(l.children).filter(function (n) { return !n.matches('.chat-intro, .sugerencias'); }); }

  function aIsla(m) { try { puente.postMessage({ accion: 'isla', hacer: 'aIsla', m: m }); } catch (e) {} }

  /* ---------------- Hablar, en esta ventana ---------------- */
  function campoHablar() { return document.querySelector('.redactar.redactar-hablar'); }
  function enHablar() { return !!(App.dom && App.dom.app && App.dom.app.classList.contains('en-hablar') && campoHablar()); }
  /* va a Hablar si hace falta y espera a que esté su campo (o se rinde a los 6 s) */
  function irAHablar() {
    return new Promise(function (ok, mal) {
      if (enHablar()) { ok(campoHablar()); return; }
      if (!(App.secretaria && App.secretaria())) { mal(new Error('No hay secretaría.')); return; }
      location.hash = '#/hablar';
      var t0 = Date.now();
      (function mirar() {
        if (enHablar()) { ok(campoHablar()); return; }
        if (Date.now() - t0 > 6000) { mal(new Error('No pude abrir Hablar.')); return; }
        setTimeout(mirar, 100);
      })();
    });
  }
  function listaHablar() {
    var r = campoHablar();
    for (var p = r && r.parentElement; p; p = p.parentElement) { var l = p.querySelector('.chat'); if (l) return l; }
    return null;
  }

  function mandar(texto) {
    return irAHablar().then(temaNuevo).then(irAHablar).then(function (red) {
      var txt = red.querySelector('textarea');
      if (!txt) throw new Error('No encontré el campo de Hablar.');
      marcar();
      txt.value = texto;
      txt.dispatchEvent(new Event('input', { bubbles: true }));
      txt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      mirar(true);
    });
  }

  function llamar() {
    if (!App.Conversacion || !App.Conversacion.arrancar) { aIsla({ tipo: 'llamada', estado: 'error', texto: 'Esta versión no puede conversar por voz.' }); return; }
    irAHablar().then(temaNuevo).then(irAHablar).then(function (red) {
      var sec = App.secretaria && App.secretaria();
      marcar();
      if (!sec || !App.Conversacion.arrancar(sec, red)) {
        aIsla({ tipo: 'llamada', estado: 'error', texto: 'Para conversar, elegí con qué habla ' + (sec ? sec.nombre : 'la secretaría') + ' en Ajustes › Voz.' });
        return;
      }
      mirar(true);
    }).catch(function (e) { aIsla({ tipo: 'llamada', estado: 'error', texto: e.message }); });
  }

  /* ---------------- la copia de la charla ---------------- */
  var SACAR = 'script, iframe, object, embed, video, audio, canvas, .bajar-chat, .chat-intro, .sugerencias';
  var TOCABLE = 'button, a[href], summary, [role="button"], input[type="checkbox"], input[type="radio"]';
  function espejo() {
    var lista = listaHablar();
    if (!lista) return '';
    var todos = hijos(lista);
    var i = desde ? todos.indexOf(desde) : -1;
    var nuevos = i >= 0 ? todos.slice(i + 1) : desdeN && todos.length >= desdeN ? todos.slice(desdeN) : todos;
    var caja = document.createElement('div');
    nuevos.slice(-ULTIMOS).forEach(function (n) {
      Array.prototype.forEach.call(n.querySelectorAll(TOCABLE), function (b) { if (!b.dataset.islaClic) b.dataset.islaClic = String(++nClic); });
      var c = n.cloneNode(true);
      Array.prototype.forEach.call(c.querySelectorAll('iframe, video'), function (f) {
        f.replaceWith(Object.assign(document.createElement('div'), { className: 'isla-afuera', textContent: 'Se ve en la app' }));
      });
      Array.prototype.forEach.call(c.querySelectorAll(SACAR), function (x) { x.remove(); });
      // la isla no corre nada de la página: fuera los manejadores y los enlaces javascript:
      Array.prototype.forEach.call(c.querySelectorAll('*'), function (x) {
        Array.prototype.slice.call(x.attributes).forEach(function (a) {
          if (/^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) x.removeAttribute(a.name);
        });
      });
      caja.appendChild(c);
    });
    // si es mucho, se van los mensajes más viejos (enteros: nunca un pedazo de etiqueta)
    while (caja.firstChild && caja.innerHTML.length > TOPE) caja.removeChild(caja.firstChild);
    return caja.innerHTML;
  }
  function mandarEspejo() {
    reloj = 0;
    if (!mirando) return;
    var html = espejo();
    if (html === firma) return;
    firma = html;
    aIsla({ tipo: 'espejo', html: html });
  }
  function pedirEspejo() { if (!reloj) reloj = setTimeout(mandarEspejo, 250); }
  function mirar(si) {
    mirando = !!si || enLlamada;
    if (obs) { obs.disconnect(); obs = null; }
    if (!mirando) { if (!si) nuevaPend = true; desde = null; desdeN = 0; marcado = false; return; }
    firma = '';
    pedirEspejo();
    obs = new MutationObserver(pedirEspejo);
    // toda la ventana: la charla se arma de nuevo al cambiar de sesión, así que la lista no es siempre el mismo nodo
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function clic(id) {
    var b = document.querySelector('[data-isla-clic="' + String(id).replace(/[^0-9]/g, '') + '"]');
    if (b) b.click();
  }

  /* ---------------- la llamada ---------------- */
  if (App.Conversacion && App.Conversacion.alCambiar) {
    App.Conversacion.alCambiar(function (o) {
      if (o.estado) {
        enLlamada = o.estado !== 'fin';
        if (enLlamada && !mirando) mirar(true);
        var e = App.Conversacion.estado();
        aIsla({ tipo: 'llamada', estado: o.estado, texto: o.texto || '', interrumpible: !!e.interrumpible });
      } else if (typeof o.nivel === 'number') {
        aIsla({ tipo: 'llamada', nivel: Math.round(o.nivel * 100) / 100, habla: !!o.habla });
      }
    });
  }

  function orden(o) {
    if (!o || typeof o !== 'object') return;
    switch (o.hacer) {
      case 'mandar': if (typeof o.texto === 'string' && o.texto.trim()) mandar(o.texto.trim()).catch(function (e) { aIsla({ tipo: 'llamada', estado: 'error', texto: e.message }); }); break;
      case 'llamar': llamar(); break;
      case 'terminar': if (App.Conversacion) App.Conversacion.terminar(); break;
      case 'interrumpir': if (App.Conversacion) App.Conversacion.interrumpir(); break;
      case 'mirar': mirar(!!o.si); break;
      case 'clic': clic(o.id); break;
      case 'estado':
        // la isla recién abrió (o se recargó): cómo está la llamada
        if (App.Conversacion && App.Conversacion.estado) { var e = App.Conversacion.estado(); aIsla({ tipo: 'llamada', estado: e.estado, interrumpible: !!e.interrumpible }); }
        break;
    }
  }

  return { orden: orden };
})();
