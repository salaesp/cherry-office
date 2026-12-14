/* Vista simple: la oficina reducida a la secretaría, para alguien que prefiere lo simple (una persona mayor, por ejemplo).
   Se prende por dispositivo (Ajustes › Dispositivos › Vista simple, o `?simple=1`; `?simple=0` la apaga) y queda guardada en
   ese teléfono. La oficina sigue entera detrás: el familiar entra desde su celular con la app de siempre, ve todo y aprueba.
   Usa lo mismo que el charm (backend/src/charm.ts), que ya es «la secretaría en algo chico»:
   - GET /api/charm/inicio: lo que espera una decisión (tarjetas, con sus botones), la agenda de hoy y los avisos nuevos;
   - POST /api/charm/preguntar {vivo, vista: 'simple'} + GET /api/charm/respuesta: le pregunta y mira cómo va la respuesta
     (la secretaría sabe que contesta en la vista simple: corto y sin palabras técnicas, rutas-chat.ts instruccionSimple);
   - POST /api/charm/tarjeta: el botón de una tarjeta; POST /api/charm/hablar: la respuesta leída en voz alta.
   Cuatro lugares: Inicio (ella y «lo de ahora»), Mi día (la agenda), Mi gente (las fichas de Gente) y Hablar (la última
   pregunta y respuesta, en grande). Una cosa por pantalla, letra grande, botones grandes, sin gestos ni «⋯».
   Lo que arma la familia (backend/src/cuidado.ts, GET /api/cuidado/simple) va primero en «lo de ahora»: la pregunta de la
   mañana, los remedios que se confirman y lo que mandó la familia (se contesta hablando). Lo que se le avisa a la familia
   («todavía no dio señales») no se muestra acá. */
window.App = window.App || {};
App.simple = (function () {
  'use strict';
  var q = (location.search.match(/[?&]simple=([01])/) || [])[1];
  try {
    if (q === '1') localStorage.setItem('oficina.simple', '1');
    if (q === '0') localStorage.removeItem('oficina.simple');
    return localStorage.getItem('oficina.simple') === '1';
  } catch (e) { return q === '1'; }
})();
if (App.simple) document.documentElement.classList.add('modo-simple');

App.Simple = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var raiz = null, pantalla = 'inicio', datos = null, gente = null, ultimoAviso = null, desde = 0, timer = 0;
  var charla = { estado: 'nada', tuyo: '', respuesta: '', haciendo: '', opciones: null, sino: false, error: '' };
  var grab = null, segundos = 0, escribiendo = false, contestando = null, preguntas = [], nPregunta = 0, sonando = null;
  /* lo de la familia (cuidado.ts) y lo que dijo ella al contestarle una tarjeta («¡Qué bueno!»), por un rato en el globo */
  var cuidado = null, dijo = null;

  var DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  /* ---------- prender y apagar (Ajustes › Dispositivos) ---------- */
  function poner(si) {
    try { if (si) localStorage.setItem('oficina.simple', '1'); else localStorage.removeItem('oficina.simple'); } catch (e) {}
    location.replace(location.pathname + (App.movil ? '?movil=1' : ''));
  }
  /* la parte de Ajustes › Dispositivos: el interruptor de este dispositivo */
  function pintarAjuste(crear) {
    var hj = crear({ titulo: 'Vista simple' });
    var sw = App.interruptor(App.simple, function (si) { poner(si); }, 'Vista simple en este dispositivo');
    App.add(hj.cuerpo, h('div.aj-grupo',
      h('div.aj-filas', App.ajuste('Vista simple en este dispositivo', 'Solo la secretaría, con letra y botones grandes: lo de ahora, el día, su gente y hablarle.', sw)),
      h('div.ayuda', 'Pensada para alguien que prefiere lo simple. Se elige en cada teléfono: el resto de la oficina sigue igual y se ve desde otro dispositivo.')));
  }

  /* ---------- lo de la oficina ---------- */
  function secretaria() {
    var s = App.E.oficina && App.E.oficina.secretaria;
    return s && s.agente && App.agente ? App.agente(s.agente) : null;
  }
  function nombreSec() { var a = secretaria(); return a ? a.nombre : 'tu secretaría'; }
  function duenio() {
    var p = App.E.estado && App.E.estado.perfil && App.E.estado.perfil.nombre;
    var n = String(p || (App.E.oficina && App.E.oficina.duenio) || '').trim();
    return n.split(/\s+/)[0] || '';
  }
  /* la hora de la oficina (la de /api/charm/inicio), para que el saludo y la fecha sean los de ella */
  function ahoraLocal() {
    if (datos && datos.ahora) return new Date((datos.ahora + (datos.zona || 0) * 60) * 1000);
    var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  }
  function saludo() {
    var hh = ahoraLocal().getUTCHours();
    var s = hh < 6 ? 'Buenas noches' : hh < 13 ? 'Buen día' : hh < 20 ? 'Buenas tardes' : 'Buenas noches';
    return duenio() ? s + ', ' + duenio() : s;
  }
  function fecha() { var d = ahoraLocal(); return DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' de ' + MESES[d.getUTCMonth()]; }

  /* la charla de hoy con la secretaría: una por día, guardada en el teléfono */
  function sesion() {
    var hoy = ahoraLocal().toISOString().slice(0, 10), s = null;
    try { s = JSON.parse(localStorage.getItem('oficina.simple.sesion') || 'null'); } catch (e) {}
    if (!s || s.dia !== hoy || !/^[0-9a-f-]{36}$/i.test(s.id || '')) {
      s = { dia: hoy, id: App.uuid() };
      try { localStorage.setItem('oficina.simple.sesion', JSON.stringify(s)); } catch (e) {}
    }
    return s.id;
  }

  function traer() {
    traerCuidado();
    return api().get('/api/charm/inicio', { desde: desde }).then(function (r) {
      // los avisos para la familia (los de cuidado.ts: «todavía no dio señales») no son para ella
      var suyos = (r.avisos || []).filter(function (a) { return !a.familia; });
      if (!datos) desde = r.ultimo || 0;   // los avisos de antes de abrir no se muestran
      else if (r.avisos && r.avisos.length) { if (suyos.length) ultimoAviso = suyos[suyos.length - 1]; desde = r.ultimo || desde; }
      datos = r;
      if (pantalla === 'inicio' || pantalla === 'dia' || pantalla === 'pregunta') pintar();
    }).catch(function (e) { if (!datos) { datos = { error: e.message, tarjetas: [], agenda: [] }; pintar(); } });
  }
  function traerCuidado() {
    return api().get('/api/cuidado/simple').then(function (r) {
      var antes = JSON.stringify(cuidado && cuidado.tarjetas);
      cuidado = r;
      if (antes !== JSON.stringify(r.tarjetas) && (pantalla === 'inicio' || pantalla === 'pregunta')) pintar();
    }).catch(function () {});
  }
  /* lo de ahora: primero lo de la familia y después lo de la oficina */
  function todas() { return ((cuidado && cuidado.tarjetas) || []).concat((datos && datos.tarjetas) || []); }
  function vigilar() {
    clearInterval(timer);
    timer = setInterval(function () { if (!document.hidden) traer(); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) traer(); });
  }

  /* ---------- piezas ---------- */
  function icono(d, tam) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', tam || 28); s.setAttribute('height', tam || 28);
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = d;
    return s;
  }
  var I = {
    casa: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
    dia: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    gente: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.5c2.6.2 4.2 1.9 4.6 4.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    volver: '<path d="M15 5l-7 7 7 7"/>',
    sonar: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    lapiz: '<path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z"/>',
    listo: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    parar: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
    mandar: '<path d="M4 12l16-8-6 16-3-6.5z"/>',
    escudo: '<path d="M12 3l7 3v5.5c0 4.4-3 7.9-7 9.5-4-1.6-7-5.1-7-9.5V6z"/><path d="M12 8.5v4.5M12 16.2v.1"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>'
  };
  function boton(texto, op) {
    op = op || {};
    return h('button.sim-btn' + (op.clase ? '.' + op.clase : ''), { type: 'button', onclick: op.accion, disabled: op.desactivado }, op.icono ? icono(I[op.icono], op.tam) : null, texto);
  }
  function cara(tam) {
    var a = secretaria();
    return h('span.sim-cara', { style: { width: tam + 'px', height: tam + 'px' } }, a ? App.retratoImg(a, 'sim-cara-img', tam * 2) : null);
  }
  function volver() { return h('button.sim-volver', { type: 'button', onclick: function () { ir('inicio'); } }, icono(I.volver, 26), 'Volver'); }
  /* abajo de Inicio, Mi día y Mi gente: «Hablar con …» fijo arriba de la barra, siempre al alcance del pulgar */
  function barra() {
    return [h('div.sim-fijo', boton('Hablar con ' + nombreSec(), { clase: 'principal.enorme', icono: 'mic', tam: 34, accion: function () { ir('hablar'); empezar(); } })), pestanas()];
  }
  function pestanas() {
    var tabs = [['inicio', 'Inicio', I.casa], ['dia', 'Mi día', I.dia], ['gente', 'Mi gente', I.gente]];
    return h('nav.sim-barra', { 'aria-label': 'Secciones' }, tabs.map(function (t) {
      return h('button.sim-tab' + (pantalla === t[0] ? '.sel' : ''), { type: 'button', 'aria-current': pantalla === t[0] ? 'page' : null, onclick: function () { ir(t[0]); } }, icono(t[2]), t[1]);
    }));
  }
  function titulo(t, sub) { return h('div.sim-titulo', h('h1', t), sub ? h('p', sub) : null); }

  /* ---------- ir de un lugar a otro: cada pantalla deja una entrada en el historial (el Atrás del teléfono vuelve) ---------- */
  function ir(p, sinHistorial) {
    if (p === pantalla) return pintar();
    if (pantalla === 'hablar') { parar(); cancelarGrabacion(); }
    pantalla = p;
    if (!sinHistorial) history.pushState({ simple: p }, '', '#/simple/' + p);
    if (p === 'gente' && !gente) traerGente();
    pintar();
    if (raiz) raiz.scrollTop = 0;
  }
  window.addEventListener('popstate', function (e) {
    if (!App.simple || !raiz) return;
    var p = (e.state && e.state.simple) || 'inicio';
    if (p !== pantalla) ir(p, true);
  });

  function pintar() {
    if (!raiz) return;
    var p = { inicio: inicio, dia: miDia, gente: miGente, hablar: hablar, pregunta: pregunta, salir: salir }[pantalla] || inicio;
    App.vaciar(raiz);
    App.add(raiz, p());
  }

  /* ---------- Inicio: ella y lo de ahora ---------- */
  function queDice() {
    var t = todas(), ag = (datos && datos.agenda) || [];
    if (dijo && Date.now() < dijo.hasta) return dijo.texto;
    if (t[0] && t[0].tipo === 'manana') return t[0].titulo;
    if (t[0] && t[0].dice) return t[0].dice;
    if (ultimoAviso && Date.now() / 1000 - ultimoAviso.cuando < 3600) return ultimoAviso.titulo + (ultimoAviso.texto ? '. ' + ultimoAviso.texto : '');
    if (datos && datos.error) return 'No me puedo conectar ahora. Probá en un rato.';
    if (t.length > 1) return 'Tengo ' + t.length + ' cosas para preguntarte.';
    if (t.length === 1) return 'Tengo algo para preguntarte.';
    var prox = ag.filter(function (f) { return /^\d{1,2}:\d{2}$/.test(f.hora); })[0];
    if (prox) return 'Lo próximo: ' + prox.texto + ', a las ' + prox.hora + '.';
    if (ag.length) return 'Hoy tenés ' + App.plural(ag.length, 'cosa', 'cosas') + ' anotadas.';
    return datos ? 'Hoy no tenés nada anotado. Si necesitás algo, hablame.' : 'Un momento…';
  }
  function inicio() {
    var t = todas(), ag = (datos && datos.agenda) || [];
    var ahora = null;
    if (t.length) ahora = t[0].tipo === 'manana' ? manana(t[0], t.length - 1) : tarjeta(t[0], t.length > 1 ? t.length - 1 : 0);
    else {
      var prox = ag.filter(function (f) { return /^\d{1,2}:\d{2}$/.test(f.hora); })[0] || ag[0];
      if (prox) ahora = h('section.sim-ahora', h('p.sim-rotulo', /^\d/.test(prox.hora) ? 'Lo próximo · ' + prox.hora : 'Para hoy'), h('p.sim-grande', prox.texto),
        prox.tipo === 'tarea' ? h('p.sim-sub', 'Para hacer') : null);
    }
    return [h('main.sim-pantalla',
      titulo(saludo(), fecha()),
      h('div.sim-ella', cara(84), h('p.sim-globo', queDice())),
      ahora),
      barra()];
  }
  /* una tarjeta (lo que espera una decisión) con sus botones grandes; «contestar» se contesta hablando */
  var ICONO_BOTON = { contestar: 'mic', escuchar: 'sonar', tomado: 'listo' };
  function tarjeta(x, mas) {
    var botones = (x.botones || []).map(function (b, i) {
      var ico = x.tipo ? ICONO_BOTON[b.id] : null;
      return boton(b.titulo, { clase: b.fuerte || i === 0 ? 'principal' : b.id === 'visto' ? 'chico' : 'segundo', icono: ico, tam: ico === 'sonar' ? 24 : null, accion: function (e) { tocarTarjeta(x, b, e.currentTarget); } });
    });
    if (x.contestar) botones.push(boton('Contestarle hablando', { clase: 'segundo', icono: 'mic', accion: function () { contestando = x; ir('hablar'); empezar(); } }));
    var alerta = x.tipo === 'alerta';
    return h('section.sim-ahora' + (alerta ? '.sim-alerta' : ''),
      alerta ? h('p.sim-rotulo.sim-peligro', icono(I.escudo, 22), x.rotulo) : h('p.sim-rotulo', x.rotulo || 'Te pregunta'),
      x.foto ? h('img.sim-foto', { src: x.foto, alt: 'La foto que te mandó ' + (x.de || 'tu familia') }) : null,
      h('p.' + (x.tipo === 'mensaje' ? 'sim-mensaje' : 'sim-grande'), x.tipo === 'mensaje' ? '«' + x.titulo + '»' : x.titulo),
      x.detalle ? h('p.sim-sub.sim-cortado', x.detalle) : null,
      botones.length ? h('div.sim-botones', botones) : null,
      mas ? masCosas(mas) : null);
  }
  function masCosas(mas) {
    return h('button.sim-enlace', { type: 'button', onclick: function () { preguntas = todas(); nPregunta = 1; ir('pregunta'); } }, mas === 1 ? 'Hay una cosa más' : 'Hay ' + mas + ' cosas más');
  }
  /* la pregunta de la mañana: la pregunta va en el globo y los botones abajo, sin tarjeta */
  function manana(x, mas) {
    return h('div.sim-manana',
      h('div.sim-botones', (x.botones || []).map(function (b, i) {
        return boton(b.titulo, { clase: i === 0 ? 'principal' : 'segundo', icono: i === 0 ? 'sol' : null, accion: function (e) { tocarTarjeta(x, b, e.currentTarget); } });
      })),
      x.detalle ? h('p.sim-sub.sim-centro', x.detalle) : null,
      mas ? masCosas(mas) : null);
  }
  /* lo de la familia (cuidado.ts): se contesta acá; «contestar» graba lo que dice y «escuchar» lo lee en voz alta */
  function tocarCuidado(x, b, el) {
    var partes = String(x.id).split(':');
    if (b.id === 'contestar') { contestando = x; ir('hablar'); empezar(); return; }
    if (b.id === 'escuchar') { leer((x.de || 'Tu familia') + ' te dice: ' + x.titulo, true); return; }
    if (el) el.disabled = true;
    api().post('/api/cuidado/simple/responder', { tipo: x.tipo, id: partes[1], valor: b.id }).then(function (r) {
      cuidado = r;
      if (r.dice) dijo = { texto: r.dice, hasta: Date.now() + 60000 };
      preguntas = preguntas.filter(function (t) { return t.id !== x.id; });
      if (pantalla === 'pregunta' && !preguntas.length) ir('inicio'); else pintar();
    }).catch(function (e) { if (el) el.disabled = false; App.fallo(e); });
  }
  function tocarTarjeta(x, b, el) {
    if (x.tipo) return tocarCuidado(x, b, el);
    if (el) el.disabled = true;
    api().post('/api/charm/tarjeta', { id: x.id, accion: b.id }).then(function () {
      App.guardado('Listo.');
      if (datos && datos.tarjetas) datos.tarjetas = datos.tarjetas.filter(function (t) { return t.id !== x.id; });
      preguntas = preguntas.filter(function (t) { return t.id !== x.id; });
      if (pantalla === 'pregunta' && !preguntas.length) ir('inicio'); else pintar();
      traer();
    }).catch(function (e) { if (el) el.disabled = false; App.fallo(e); });
  }

  /* ---------- Una pregunta por vez (cuando hay varias) ---------- */
  function pregunta() {
    if (!preguntas.length) preguntas = todas();
    if (!preguntas.length) return inicio();
    if (nPregunta >= preguntas.length) nPregunta = 0;
    var x = preguntas[nPregunta];
    return h('main.sim-pantalla',
      h('div.sim-arriba', volver(), preguntas.length > 1 ? h('p.sim-cuenta', (nPregunta + 1) + ' de ' + preguntas.length) : null),
      h('div.sim-ella', cara(56), h('p.sim-quien', nombreSec() + ' te pregunta')),
      tarjeta(x, 0),
      h('div.sim-relleno'),
      preguntas.length > 1 ? boton('Después', { clase: 'segundo', accion: function () { nPregunta = (nPregunta + 1) % preguntas.length; pintar(); } }) : null);
  }

  /* ---------- Mi día: la agenda de hoy ---------- */
  function miDia() {
    var ag = (datos && datos.agenda) || [];
    var filas = ag.map(function (f) {
      var conHora = /^\d{1,2}:\d{2}$/.test(f.hora);
      return h('div.sim-fila', h('p.sim-hora', conHora ? f.hora : f.hora === 'Hoy' ? 'Hoy' : f.hora),
        h('div', h('p.sim-que', f.texto), f.tipo === 'tarea' ? h('p.sim-sub', conHora || f.hora === 'Hoy' ? 'Para hacer' : 'Quedó pendiente') : null));
    });
    return [h('main.sim-pantalla',
      titulo('Mi día', fecha()),
      filas.length ? h('div.sim-lista', filas) : h('div.sim-vacio', cara(72), h('p', 'Hoy no tenés nada anotado.'), h('p.sim-sub', 'Lo que tenés en el calendario aparece acá.')),
      h('button.sim-enlace', { type: 'button', onclick: function () { ir('hablar'); mandar('¿Qué tengo mañana?', false); } }, '¿Y mañana?')),
      barra()];
  }

  /* ---------- Mi gente: las personas que conoce la secretaría ---------- */
  function traerGente() {
    api().get('/api/secretaria/memoria/gente').then(function (r) { gente = r.personas || []; if (pantalla === 'gente') pintar(); })
      .catch(function () { gente = []; if (pantalla === 'gente') pintar(); });
  }
  var TINTES = ['#3f5f86', '#7a5a2c', '#7b4a78', '#2f6b5a', '#8a4b3a', '#4a5f2c'];
  function tinte(n) { var s = 0; for (var i = 0; i < n.length; i++) s = (s * 31 + n.charCodeAt(i)) >>> 0; return TINTES[s % TINTES.length]; }
  function miGente() {
    var lista = null;
    if (!gente) lista = App.cargando('Buscando a tu gente…');
    else if (!gente.length) lista = h('div.sim-vacio', cara(72), h('p', nombreSec() + ' todavía no conoce a nadie.'), h('p.sim-sub', 'Contale de tu familia y tus amigos, y los anota.'));
    else lista = h('div.sim-lista', gente.slice(0, 12).map(function (p) {
      var nombre = String(p.nombre || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim() || p.nombre;
      return h('section.sim-persona',
        h('div.sim-persona-arriba',
          h('span.sim-inicial', { style: { background: tinte(nombre) }, 'aria-hidden': 'true' }, nombre.charAt(0).toUpperCase()),
          h('div', h('p.sim-que', p.nombre), p.pendientes ? h('p.sim-sub.sim-aviso', 'Hay algo pendiente') : null)),
        boton('¿Qué hay de ' + nombre.split(' ')[0] + '?', { clase: 'segundo', icono: 'mic', accion: function () { ir('hablar'); mandar('¿Qué hay de ' + p.nombre + '?', false); } }));
    }));
    return [h('main.sim-pantalla',
      titulo('Mi gente'),
      lista,
      h('div.sim-relleno'),
      h('button.sim-salir', { type: 'button', onclick: function () {
        if (cuidado && cuidado.codigo) { ir('salir'); return; }
        App.confirmar('¿Pasar a la vista completa?', 'Se ve toda la oficina, con letra chica. Se vuelve a la vista simple desde Ajustes › Dispositivos.', 'Pasar').then(function (si) { if (si) poner(false); });
      } }, 'Vista completa')),
      barra()];
  }

  /* ---------- Salir a la vista completa con el código de la familia (Ajustes › Cuidado) ---------- */
  function salir() {
    var campo = h('input.sim-campo.sim-codigo', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 6, 'aria-label': 'El código de la familia' });
    var error = h('p.sim-sub.sim-aviso', { hidden: true }, 'Ese no es el código.');
    setTimeout(function () { campo.focus(); }, 50);
    function probar(e) {
      var b = e && e.currentTarget;
      if (b) b.disabled = true;
      api().post('/api/cuidado/simple/salir', { codigo: campo.value.trim() }).then(function (r) {
        if (r.ok) return poner(false);
        if (b) b.disabled = false;
        error.hidden = false; campo.value = ''; campo.focus();
      }).catch(function (e2) { if (b) b.disabled = false; App.fallo(e2); });
    }
    campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') probar(); });
    return h('main.sim-pantalla', volver(), titulo('Vista completa', 'Para pasar, poné el código de la familia.'), campo, error,
      boton('Pasar', { clase: 'principal', accion: probar }), h('div.sim-relleno'));
  }

  /* ---------- Hablar: la última pregunta y respuesta, en grande ---------- */
  function hablar() {
    var c = charla, cuerpo = [];
    if (contestando) cuerpo.push(h('p.sim-contestando', contestando.tipo === 'mensaje' ? 'Contestándole a ' + (contestando.de || 'tu familia') : 'Contestando a: ' + contestando.titulo));
    if (c.tuyo) cuerpo.push(h('p.sim-tuyo', c.tuyo));
    if (c.estado === 'escuchando') cuerpo.push(h('div.sim-escucho', h('span.sim-punto'), h('p.sim-grande', 'Te escucho…'), h('p.sim-sub', 'Hablá con calma. Cuando termines, tocá el botón.')));
    else if (c.estado === 'escribiendo') cuerpo.push(h('div.sim-ella', cara(56), h('p.sim-quien', 'Escribiendo lo que dijiste…')));
    else if (c.estado === 'pensando') cuerpo.push(h('div.sim-respuesta', h('div.sim-ella', cara(56), h('p.sim-quien', nombreSec())),
      c.respuesta ? h('p.sim-dice', c.respuesta) : h('p.sim-sub', c.haciendo ? 'Está ' + minuscula(c.haciendo) + '…' : 'Está pensando…')));
    else if (c.estado === 'listo') {
      cuerpo.push(h('div.sim-respuesta', h('div.sim-ella', cara(56), h('p.sim-quien', nombreSec())), h('p.sim-dice', c.respuesta)));
      var ops = c.opciones && c.opciones.length ? c.opciones : c.sino ? ['Sí', 'No'] : null;
      if (ops) cuerpo.push(h('div.sim-botones', ops.map(function (o, i) { return boton(o, { clase: i === 0 && c.sino ? 'principal' : 'segundo', accion: function () { mandar(o, false); } }); })));
      cuerpo.push(boton(sonando ? 'Parar' : 'Escuchar de nuevo', { clase: 'chico', icono: sonando ? 'parar' : 'sonar', tam: 24, accion: function () { if (sonando) parar(); else leer(c.respuesta, true); } }));
    } else if (c.estado === 'error') cuerpo.push(h('div.sim-respuesta', h('div.sim-ella', cara(56), h('p.sim-quien', nombreSec())), h('p.sim-dice', c.error)));
    else cuerpo.push(h('div.sim-vacio', cara(96), h('p.sim-grande', '¿Qué necesitás?'), h('p.sim-sub', 'Tocá «Hablar» y decímelo. Te contesto acá y en voz alta.')));

    var abajo;
    if (c.estado === 'escuchando') abajo = [boton('Listo, ya está', { clase: 'rojo.enorme', icono: 'parar', tam: 34, accion: terminar }),
      boton('Cancelar', { clase: 'segundo', accion: function () { cancelarGrabacion(); charla.estado = charla.respuesta ? 'listo' : 'nada'; pintar(); } })];
    else if (escribiendo) {
      var campo = h('textarea.sim-campo', { rows: 3, placeholder: 'Escribí acá', 'aria-label': 'Escribile a ' + nombreSec() });
      setTimeout(function () { campo.focus(); }, 50);
      abajo = [campo, boton('Mandar', { clase: 'principal', icono: 'mandar', accion: function () { var v = campo.value.trim(); if (v) { escribiendo = false; mandar(v, false); } } }),
        boton('Mejor hablo', { clase: 'segundo', icono: 'mic', accion: function () { escribiendo = false; empezar(); } })];
    } else {
      var ocupado = c.estado === 'escribiendo' || c.estado === 'pensando';
      abajo = [boton('Hablar', { clase: 'principal.enorme', icono: 'mic', tam: 34, desactivado: ocupado || !App.Grabadora.puede(), accion: empezar }),
        boton('Prefiero escribir', { clase: 'segundo', icono: 'lapiz', tam: 24, desactivado: ocupado, accion: function () { escribiendo = true; pintar(); } })];
    }
    return h('main.sim-pantalla.sim-hablar', volver(), h('div.sim-charla', cuerpo), h('div.sim-relleno'), h('div.sim-abajo', abajo));
  }
  function minuscula(t) { return t.charAt(0).toLowerCase() + t.slice(1); }

  function empezar() {
    escribiendo = false;
    if (!App.Grabadora.puede()) { escribiendo = true; pintar(); return; }
    cancelarGrabacion(); parar();
    grab = App.Grabadora.crear({ alTope: terminar });
    charla.estado = 'escuchando'; charla.tuyo = ''; pintar();
    grab.empezar().catch(function (e) { grab = null; charla.estado = 'nada'; escribiendo = true; pintar(); App.aviso(e.message, true); });
  }
  function cancelarGrabacion() { if (grab) { grab.cancelar(); grab = null; } }
  function terminar() {
    if (!grab) return;
    var wav = grab.terminar(); grab = null;
    if (!wav) { charla.estado = 'nada'; pintar(); App.aviso('No escuché nada. Probá de nuevo.', true); return; }
    charla.estado = 'escribiendo'; pintar();
    App.Grabadora.transcribir(wav).then(function (texto) {
      if (!String(texto || '').trim()) { charla.estado = 'nada'; pintar(); App.aviso('No te entendí. Probá de nuevo.', true); return; }
      mandar(texto, true);
    }).catch(function (e) { charla.estado = 'error'; charla.error = 'No pude entender el audio: ' + e.message; pintar(); });
  }
  /* le pregunta a la secretaría (o le contesta a una tarjeta) y va mirando cómo viene la respuesta */
  function mandar(texto, deVoz) {
    parar();
    charla = { estado: 'pensando', tuyo: texto, respuesta: '', haciendo: '', opciones: null, sino: false, error: '' };
    if (pantalla === 'hablar') pintar();
    if (contestando && contestando.tipo === 'mensaje') {
      var m = contestando; contestando = null;
      api().post('/api/cuidado/simple/contestar', { id: String(m.id).split(':')[1], texto: texto }).then(function (r) { cuidado = r; fin({ reply: r.dice || 'Listo, se lo mandé.' }); })
        .catch(function (e) { fin({ error: e.message }); });
      return;
    }
    if (contestando) {
      var x = contestando; contestando = null;
      api().post('/api/charm/preguntar', { texto: texto, tarjeta: x.id }).then(function (r) { fin({ reply: r.reply || 'Listo, se lo mandé.' }); traer(); })
        .catch(function (e) { fin({ error: e.message }); });
      return;
    }
    // le preguntó algo: dio señales, y la charla queda como suya (la familia no la ve en la lista, cuidado.ts)
    // lo que dijo se mira por estafas (estafa.ts) y no se guarda; si parece una, su Inicio lo muestra primero
    api().post('/api/cuidado/simple/uso', { sesion: sesion(), texto: texto }).then(function (r) { if (r && r.alerta) traerCuidado(); }).catch(function () {});
    api().post('/api/charm/preguntar', { texto: texto, sesion: sesion(), vivo: true, voz: !!deVoz, vista: 'simple' }).then(function (r) { mirar(r.id); })
      .catch(function (e) { fin({ error: e.message }); });
  }
  function mirar(id) {
    setTimeout(function () {
      api().get('/api/charm/respuesta', { id: id }).then(function (r) {
        if (r.listo) return fin(r);
        charla.respuesta = r.texto || ''; charla.haciendo = r.haciendo || '';
        if (pantalla === 'hablar') pintar();
        mirar(id);
      }).catch(function (e) { fin({ error: e.message }); });
    }, 1200);
  }
  function fin(r) {
    if (r.error) { charla.estado = 'error'; charla.error = 'No pude preguntarle: ' + r.error; }
    else {
      charla.estado = 'listo'; charla.respuesta = String(r.reply || '').trim() || 'Listo.';
      charla.opciones = r.opciones || null; charla.sino = !!r.sino;
      leer(charla.respuesta, false);
    }
    if (pantalla === 'hablar') pintar();
  }

  /* ---------- leer en voz alta (la voz de la oficina, Ajustes › Voz) ---------- */
  function leer(texto, pedido) {
    parar();
    fetch('/api/charm/hablar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto: texto }) })
      .then(function (r) { if (!r.ok) throw new Error('sin voz'); return r.blob(); })
      .then(function (b) {
        var a = new Audio(URL.createObjectURL(b));
        sonando = a;
        a.onended = function () { if (sonando === a) { sonando = null; if (pantalla === 'hablar') pintar(); } };
        if (pantalla === 'hablar') pintar();
        return a.play();
      })
      .catch(function () { sonando = null; if (pedido) App.aviso('La voz no está configurada: pedile a tu familia que la prenda en Ajustes › Voz.', true); if (pantalla === 'hablar') pintar(); });
  }
  function parar() { if (sonando) { try { sonando.pause(); } catch (e) {} sonando = null; } }

  /* ---------- montar ---------- */
  function montar(el) {
    raiz = h('div.sim-app');
    App.vaciar(el).appendChild(raiz);
    var p = (location.hash.match(/^#\/simple\/(\w+)/) || [])[1];
    pantalla = p && /^(dia|gente)$/.test(p) ? p : 'inicio';
    history.replaceState({ simple: pantalla }, '', '#/simple/' + pantalla);
    if (pantalla === 'gente') traerGente();
    pintar();
    traer();
    vigilar();
  }

  return { montar: montar, pintarAjuste: pintarAjuste, poner: poner };
})();
