/* La oficina en obra mientras se actualiza la versión web (bocetos/obra-actualizando.html, versión liviana).
   App.Obra.vigilar(commit) se llama al apretar «Actualizar ahora» (ajustes.js) o al abrir la app con una actualización
   en curso (App.Actualizacion.poner). Pinta, fija sobre toda la app, un velo que difumina lo de atrás, una cinta de obra que cruza por el medio y un cartel
   con la etapa,
   y pregunta GET /api/actualizacion cada 2 s: `etapa` dice por dónde va actualizar.sh; si no contesta, el servidor se está
   reiniciando. Cuando vuelve con otro commit, inauguración y se recarga la página. Si falla, el cartel ofrece ver qué
   pasó o volver a intentar. Todo corre en el navegador: sigue aunque el servidor esté caído. */
window.App = window.App || {};
App.Obra = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var PASOS = ['planos', 'materiales', 'construyendo', 'reinicio'];
  var TEXTOS = {
    planos: ['Llegan los planos', 'Bajando los cambios nuevos.'],
    materiales: ['Descargando materiales', 'Instalando lo que necesita la versión nueva.'],
    construyendo: ['Construyendo', 'Compilando el servidor.'],
    reinicio: ['Se corta la luz', 'El servidor se reinicia. Vuelve en unos segundos.'],
    listo: ['Inauguración', 'Todo listo. Recargando la página…'],
    falla: ['Obra suspendida', 'La actualización no terminó. La oficina sigue funcionando como antes.']
  };
  var LOG = { planos: '› Buscando cambios…', materiales: '› Instalando dependencias…', construyendo: '› Compilando…', reinicio: '› Reiniciando el servidor…' };
  var MAX = 10 * 60000;
  var el = null, r = {}, activa = false, antes = null, desde = 0, cuantos = 0, espera = null, reloj = null, pasos = [];
  var tapa = null, inertes = [];

  /* mientras dura la obra la app no se usa: una tapa transparente encima de todo se come los clics, el resto queda
     inerte (ni foco ni Tab) y las teclas no llegan a los atajos. Se suelta si la obra falla (el cartel deja reintentar)
     o termina. */
  function tragarTecla(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  function bloquear() {
    if (tapa) return;
    var ae = document.activeElement; if (ae && ae.blur) ae.blur();
    tapa = h('div.obra-tapa', { 'aria-hidden': 'true' });
    [].forEach.call(document.body.children, function (n) {
      if (n === el || n.inert || n.tagName === 'SCRIPT') return;
      n.inert = true; inertes.push(n);
    });
    document.body.appendChild(tapa);
    window.addEventListener('keydown', tragarTecla, true);
    window.addEventListener('keyup', tragarTecla, true);
    document.documentElement.classList.add('en-obra');
  }
  function soltar() {
    if (!tapa) return;
    inertes.forEach(function (n) { n.inert = false; }); inertes = [];
    if (tapa.parentNode) tapa.parentNode.removeChild(tapa); tapa = null;
    window.removeEventListener('keydown', tragarTecla, true);
    window.removeEventListener('keyup', tragarTecla, true);
    document.documentElement.classList.remove('en-obra');
  }

  function montar() {
    /* la obra va fija sobre toda la app (en escritorio y en el celular): la cinta cruza todo, por encima de las
       listas, la charla y los detalles, y un velo difumina lo de atrás para que se note que no se puede usar */
    var movil = document.documentElement.classList.contains('modo-movil');
    if (!vistaDe()) return false;
    var padre = document.body;
    if (el && el.parentNode === padre) return true;
    if (el && el.parentNode) el.parentNode.removeChild(el);
    r.txt = h('div.obra-cinta-txt');
    r.cinta = h('div.obra-cinta', { 'aria-hidden': 'true' }, r.txt);
    r.titulo = h('b', 'OBRA EN CURSO'); r.reloj = h('span', '0:00');
    r.etapa = h('div.obra-etapa'); r.sub = h('div.obra-sub'); r.log = h('div.obra-log');
    r.pasos = h('ol.obra-pasos', h('li', 'Planos'), h('li', 'Materiales'), h('li', 'Obra'), h('li', 'Luz'));
    r.reintentar = h('button.prim', { type: 'button', onclick: reintentar }, 'Volver a intentar');
    r.cartel = h('div.obra-cartel', { role: 'status', 'aria-live': 'polite' },
      h('div.obra-cab', r.titulo, r.reloj, h('button', { type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: terminar }, App.icono('cerrar'))),
      h('div.obra-cuerpo', r.etapa, r.sub, r.pasos, r.log,
        h('div.obra-acc', r.reintentar, h('button', { type: 'button', onclick: verQuePaso }, 'Ver lo que pasó'))));
    r.grande = h('div.obra-inaug-grande'); r.inaugSub = h('div.obra-inaug-sub');
    r.inaug = h('div.obra-inaug', { 'aria-hidden': 'true' }, h('div.obra-inaug-chico', 'INAUGURACIÓN'), r.grande, r.inaugSub);
    el = h('div.obra' + (movil ? '.obra-movil' : ''), h('div.obra-velo'), r.cinta, r.cartel, r.inaug);
    var riel = movil && App.dom.app.querySelector('.riel');
    if (riel) el.style.setProperty('--obra-abajo', riel.offsetHeight + 'px');
    padre.appendChild(el);
    return true;
  }
  function vistaDe() { return App.dom && App.dom.app && App.dom.app.querySelector('.vista'); }
  function cinta(texto) {
    App.vaciar(r.txt);
    for (var i = 0; i < 8; i++) r.txt.appendChild(h('span', texto));
  }
  function plural(n) { return n === 1 ? '1 cambio nuevo' : n + ' cambios nuevos'; }
  function poner(etapa, log) {
    el.setAttribute('data-etapa', etapa);
    var t = TEXTOS[etapa], i = etapa === 'listo' ? 4 : etapa === 'falla' ? Math.max(0, PASOS.indexOf(pasos[pasos.length - 1])) : PASOS.indexOf(etapa);
    if (etapa !== 'listo' && etapa !== 'falla' && pasos[pasos.length - 1] !== etapa) pasos.push(etapa);
    r.titulo.textContent = etapa === 'falla' ? 'OBRA SUSPENDIDA' : etapa === 'listo' ? 'OBRA TERMINADA' : 'OBRA EN CURSO';
    r.etapa.textContent = t[0]; r.sub.textContent = t[1];
    r.log.textContent = log || LOG[etapa] || '';
    [].forEach.call(r.pasos.children, function (li, j) { li.className = j < i ? 'hecho' : j === i ? 'ahora' : ''; });
  }
  function contar() {
    var s = Math.floor((Date.now() - desde) / 1000);
    r.reloj.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /* arranca la obra; `commit` es el commit con el que corre el servidor ahora, `nuevos` cuántos cambios trae */
  function vigilar(commit, nuevos) {
    if (activa || !montar()) return;
    activa = true; antes = commit; desde = Date.now(); cuantos = nuevos || 0; pasos = [];
    el.classList.remove('ver', 'suelta'); r.cinta.classList.remove('suelta'); r.inaug.classList.remove('ver');
    cinta('EN OBRA · ACTUALIZANDO' + (cuantos ? ' · ' + plural(cuantos).toUpperCase() : '') + ' · VOLVEMOS EN UN RATO');
    poner('planos');
    vistaDe().classList.add('en-obra');
    bloquear();
    if (App.Oficina && App.Oficina.encuadrar) App.Oficina.encuadrar();
    void el.offsetWidth;   // para que la cinta y el cartel entren con su transición
    el.classList.add('ver');
    contar(); clearInterval(reloj); reloj = setInterval(contar, 1000);
    seguir();
  }
  function seguir() {
    clearTimeout(espera);
    if (Date.now() - desde > MAX) { terminar(); App.aviso('La actualización está tardando demasiado. Fijate en Ajustes › Sistema.', true); return; }
    espera = setTimeout(consultar, 2000);
  }
  function consultar() {
    if (!activa) return;
    App.api.get('/api/actualizacion').then(function (e) {
      if (!activa) return;
      if (e.actual && e.actual.commit !== antes) { listo(e); return; }
      if (!e.corriendo) {
        var u = e.ultima;
        if (App.Actualizacion) App.Actualizacion.poner(e);
        if (u && u.terminada && !u.ok) { falla(u); return; }
        terminar(); App.aviso('El servidor se reinició.');
        return;
      }
      poner(e.etapa || 'planos'); seguir();
    }).catch(function () {
      if (!activa) return;
      poner('reinicio'); seguir();   // no contesta: se está reiniciando
    });
  }
  function listo(e) {
    clearTimeout(espera); clearInterval(reloj);
    poner('listo', '› Listo: ' + e.actual.version);
    r.cinta.classList.add('suelta');
    r.grande.textContent = 'Oficina ' + e.actual.version;
    r.inaugSub.textContent = cuantos ? plural(cuantos) : 'Ya está al día';
    setTimeout(function () { r.inaug.classList.add('ver'); }, 700);
    setTimeout(function () { App.recargarFresca(); }, 3600);
  }
  function falla(u) {
    clearTimeout(espera); clearInterval(reloj);
    var lineas = String(u.salida || '').trim().split('\n').filter(function (l) { return l.trim(); });
    soltar();
    el.classList.add('suelta');   // la app vuelve a andar: se saca el velo y queda el cartel
    cinta('OBRA SUSPENDIDA · LA ACTUALIZACIÓN NO TERMINÓ');
    poner('falla', lineas.length ? '› ' + lineas[lineas.length - 1].trim() : '');
    r.reintentar.disabled = false;
  }
  function reintentar() {
    r.reintentar.disabled = true;
    App.api.post('/api/actualizacion').then(function () {
      var n = cuantos; terminar(true); vigilar(antes, n);
    }).catch(function (e) { r.reintentar.disabled = false; App.aviso(e.message, true); });
  }
  function verQuePaso() { terminar(); if (App.Ajustes) App.Ajustes.abrir('actualizar'); }
  function terminar(yaMismo) {
    activa = false; clearTimeout(espera); clearInterval(reloj);
    soltar();
    if (!el) return;
    if (vistaDe()) vistaDe().classList.remove('en-obra');
    el.classList.remove('ver');
    var viejo = el;
    if (yaMismo === true) { if (viejo.parentNode) viejo.parentNode.removeChild(viejo); el = null; return; }
    setTimeout(function () { if (!activa && viejo.parentNode) viejo.parentNode.removeChild(viejo); if (el === viejo && !activa) el = null; }, 700);
  }

  return { vigilar: vigilar, activa: function () { return activa; }, terminar: terminar };
})();
