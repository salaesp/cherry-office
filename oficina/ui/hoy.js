/* Columna «Hoy» (bocetos/menu-dock-y-hoy.html): en pantallas muy anchas, una columna fija a la derecha con lo que te
   espera, quién está trabajando y lo que viene más tarde. Es lo mismo que la Bandeja (parte.js: /api/parte y
   /api/charlas/pendientes), con las mismas secciones en el mismo orden, resumido en filas cortas: «Ver» abre la ventana en esa cosa y los permisos se dan ahí mismo.
   Desde ANCHO px de vista aparece abierta (o como la dejaste); se pliega a una píldora horizontal arriba a la derecha («Hoy», lo que espera y una
   flechita para abajo) que al tocarla se despliega hacia abajo (se recuerda en localStorage). Más angosta que ANCHO
   (hasta la versión de celular, 720 px) queda siempre la píldora (así «Hoy» no desaparece de arriba a la derecha): al tocarla se despliega encima, sin correr la
   ventana, y se vuelve a plegar al tocar afuera o con Esc.
   En el celular (bocetos/movil/secretaria-y-hoy.html) la Bandeja ya es esto, así que no hay columna: arriba de la barra
   aparece una píldora solo cuando hay alguien trabajando o algo te espera (y nunca en la Bandeja ni con algo abierto);
   tocarla abre una hoja con los mismos grupos (montarMovil).
   La ventana y la cámara de la oficina le dejan lugar: dock.css usa --hoy-v y nav.js acomodar() pide App.Hoy.ancho(). */
window.App = window.App || {};
App.Hoy = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var ANCHO = 1800;                 // px de vista desde donde puede quedar abierta al costado
  var MINIMO = 721;                 // px de vista desde donde está: el mismo corte que el dock (dock.css); más chico es la versión de celular
  var ABIERTA = 340, FINA = 150, AIRE = 16;   // FINA: el ancho de la píldora plegada (dock.css .hoy-col.plegada)
  var CLAVE = 'oficina.hoy.plegada';
  var col = null, cuerpo = null, cab = null;
  var plegada = false, preferida = false, abiertaChica = false, datos = { parte: null, pend: null }, pedido = 0, ultimo = 0, espera = null, vigia = null;
  try { preferida = localStorage.getItem(CLAVE) === '1'; } catch (e) {}

  function mide(px) { return window.matchMedia('(min-width: ' + px + 'px)').matches; }
  function cabe() { return !App.movil && mide(MINIMO); }
  function amplia() { return mide(ANCHO); }      // abierta, va al costado; más angosta, abierta flota encima
  function visible() { return !!col && cabe(); }
  /* lo que tapa a la derecha (con su aire): lo usan nav.js (acomodar) y dock.css (--hoy-v).
     Más angosta que ANCHO solo se reserva la píldora: desplegada flota encima de la ventana. */
  function ancho() { return visible() ? (plegada || !amplia() ? FINA : ABIERTA) + AIRE : 0; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function nombre(id) { var a = App.agente && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }

  function montar(vista) {
    if (App.movil || col) return;
    cab = h('div.hoy-cab');
    cuerpo = h('div.hoy-cuerpo');
    col = h('aside.hoy-col', { 'aria-label': 'Hoy' }, cab, cuerpo);
    vista.appendChild(col);
    aplicar();
    window.addEventListener('resize', aplicar);
    /* desplegada encima (pantalla angosta): se pliega al tocar afuera o con Esc */
    document.addEventListener('pointerdown', function (ev) {
      if (abiertaChica && !plegada && !col.contains(ev.target)) plegar(true);
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && abiertaChica && !plegada) plegar(true);
    });
    if (App.on) App.on('actividad', function () { traer(); pintarTrabajando(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) traer(true); });
    clearInterval(vigia);
    vigia = setInterval(function () { if (!document.hidden && visible()) traer(true); }, 60000);   // «hace 5 min» y lo que viene
  }

  /* muestra u oculta según el ancho y avisa a la ventana para que se acomode */
  function aplicar() {
    if (!col) return;
    var app = App.dom && App.dom.app, ver = cabe();
    if (!ver || amplia()) abiertaChica = false;
    plegada = amplia() ? preferida : !abiertaChica;
    if (app) {
      app.classList.toggle('con-hoy', ver);
      app.classList.toggle('hoy-plegada', ver && plegada);
      app.style.setProperty('--hoy-v', ancho() + 'px');
    }
    col.classList.toggle('plegada', plegada);
    col.classList.toggle('flota', ver && !plegada && !amplia());
    if (ver) { pintar(); traer(); }
    if (App.Permisos && App.Permisos.repintar) App.Permisos.repintar();   // flotan o van en Hoy según se vea
    if (App.Nav && App.Nav.acomodar) App.Nav.acomodar();
  }
  /* se despliega hacia abajo desde la píldora y se repliega hacia ella (dock.css: hoy-abrir / hoy-cerrar) */
  var relojAnim = null;
  function plegar(si) {
    if (globo) { globo.remove(); globo = null; }
    clearTimeout(relojAnim);
    col.classList.remove('abriendo', 'cerrando');
    var animar = visible() && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    function guardar() {
      if (amplia()) { preferida = si; try { localStorage.setItem(CLAVE, si ? '1' : '0'); } catch (e) {} }
      else abiertaChica = !si;
      aplicar();
    }
    if (si && animar && !plegada) {
      col.classList.add('cerrando');
      relojAnim = setTimeout(function () { col.classList.remove('cerrando'); guardar(); }, 170);
      return;
    }
    guardar();
    if (!si && animar) { col.classList.add('abriendo'); relojAnim = setTimeout(function () { col.classList.remove('abriendo'); }, 260); }
  }

  /* pide lo mismo que la Bandeja; con mucha actividad, a lo sumo cada 5 s */
  function traer(ya) {
    if (!visible() && !pil) return;
    var falta = 5000 - (Date.now() - ultimo);
    if (!ya && falta > 0) { if (!espera) espera = setTimeout(function () { espera = null; traer(true); }, falta); return; }
    ultimo = Date.now();
    var n = ++pedido;
    Promise.all([
      App.api.get('/api/parte').catch(function () { return null; }),
      App.api.get('/api/charlas/pendientes').catch(function () { return null; })
    ]).then(function (r) {
      if (n !== pedido) return;
      datos.parte = r[0] || datos.parte; datos.pend = r[1] || datos.pend;
      pintar();
      pintarMovil();
    });
  }

  /* ---------------- filas ---------------- */
  function cara(id) {
    var a = id && App.agente ? App.agente(id) : null;
    return a ? App.retratoImg(a, 'hoy-cara', 48) : h('span.hoy-cara.hoy-ico', App.icono('bandeja'));
  }
  function fila(o) {
    var accion = o.boton ? h('button.btn.chico' + (o.primario ? '.primario' : ''), { type: 'button', onclick: function (ev) { ev.stopPropagation(); o.boton.accion(ev.currentTarget); } }, o.boton.texto) : null;
    return h('div.hoy-fila' + (o.abrir ? '.tocable' : ''), o.abrir ? { role: 'button', tabindex: 0, title: o.titulo, onclick: o.abrir,
      onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); o.abrir(); } } } : { title: o.titulo },
      o.marca || cara(o.agente),
      h('div.hoy-txt', h('span.hoy-tit', o.titulo), o.sub ? h('small', o.sub) : null),
      accion);
  }
  function grupo(titulo, n, filas) {
    if (!filas.length) return null;
    return h('section.hoy-grupo', h('div.hoy-grupo-tit', h('span', titulo), n ? h('span', String(n)) : null), filas);
  }
  function aBandeja() { App.Nav.ir('#/bandeja'); }
  function perms() { return App.Permisos && App.Permisos.pendientes ? App.Permisos.pendientes() : []; }

  /* ---------------- permisos: arriba de todo ----------------
     El primero abierto (la misma tarjeta que flotaba: permisos.js, con sus tres botones); los demás en una línea que lleva
     a la Bandeja, donde están todos abiertos. Al responder el primero se abre el siguiente. */
  function bloquePermisos() {
    var ps = perms();
    if (!ps.length || !App.Permisos.tarjeta) return null;
    var resto = ps.slice(1), quienes = [];
    resto.forEach(function (x) { var n = nombre(x.agente); if (quienes.indexOf(n) < 0) quienes.push(n); });
    return h('div.hoy-permisos', App.Permisos.tarjeta(ps[0]),
      resto.length ? h('div.hoy-permisos-mas', h('span.hoy-caras', resto.slice(0, 3).map(function (x) { return cara(x.agente); })),
        h('span', plural(resto.length, 'permiso más', 'permisos más') + ' · ' + quienes.join(', ')),
        h('button.enlace', { type: 'button', onclick: aBandeja }, 'Ver todos')) : null);
  }
  /* plegada: un permiso nuevo no despliega Hoy (no te mueve la pantalla): late el escudo y sale un globo unos segundos */
  var vistos = null, globo = null, relojGlobo = null;
  function permisos(lista) {
    var ids = (lista || []).map(function (x) { return x.id; });
    var nuevos = vistos ? (lista || []).filter(function (x) { return vistos.indexOf(x.id) < 0; }) : [];
    vistos = ids;
    if (!visible()) return;
    pintar();
    if (plegada && nuevos.length) avisar(nuevos[0]);
  }
  function avisar(x) {
    if (!col) return;
    if (globo) globo.remove();
    globo = h('div.hoy-globo', { role: 'status' }, h('b', nombre(x.agente) + ' pide permiso'), h('small', App.humano.herramienta(x.herramienta) + ' · tocá Hoy'));
    col.parentNode.appendChild(globo);
    clearTimeout(relojGlobo);
    relojGlobo = setTimeout(function () { if (globo) { globo.remove(); globo = null; } }, 6000);
  }
  function aCharla(agente, session) { if (agente && session) App.Agente.abrirSesion(agente, session); else aBandeja(); }

  /* lo que te espera, en el orden de la Bandeja: permisos, preguntas y propuestas, avisos, entregas */
  function filasEsperan() {
    var p = datos.parte || {}, pend = datos.pend || {}, out = [];
    (pend.tarjetas || []).forEach(function (t) {
      var preg = t.tipo === 'pregunta';
      out.push(fila({ agente: t.agente, titulo: preg ? t.texto : (t.nombre || t.texto || 'Propuesta'),
        sub: nombre(t.agente) + (preg ? ' · te pregunta' : t.tipo === 'flujo' ? ' · propone un flujo' : ' · propone pasárselo a ' + nombre(t.para)),
        abrir: function () { aCharla(t.agente, t.session); }, boton: { texto: preg ? 'Responder' : 'Ver', accion: function () { aCharla(t.agente, t.session); } } }));
    });
    var enAcciones = {};
    (pend.acciones || []).forEach(function (a) {
      if (a.entrega) enAcciones[a.entrega] = true;
      var ver = function () { if (a.entrega) App.Entregables.abrir(a.entrega); else aCharla(a.agente, a.sid); };
      out.push(fila({ agente: a.agente, titulo: a.resumen || 'Propuesta', sub: nombre(a.agente) + ' · propone', abrir: ver, boton: { texto: 'Revisar', accion: ver } }));
    });
    (pend.cambios || []).forEach(function (g) {
      var n = (g.tarjetas || []).filter(function (t) { return t.estado !== 'descartada'; }).length;
      if (!n) return;
      out.push(fila({ agente: g.agente, titulo: plural(n, 'cambio en la oficina', 'cambios en la oficina'), sub: nombre(g.agente) + ' · propone', abrir: aBandeja, boton: { texto: 'Ver', accion: aBandeja } }));
    });
    (p.teNecesita || []).forEach(function (a) {
      out.push(fila({ agente: a.agente, marca: a.agente ? null : h('span.hoy-cara.hoy-ico', App.icono(a.tipo === 'flujo' ? 'flujo' : 'parte')),
        titulo: a.texto, sub: a.creado ? App.hace(a.creado) : null, abrir: aBandeja, boton: { texto: 'Ver', accion: aBandeja } }));
    });
    var rev = p.paraRevisar || {};
    (rev.entregas || []).filter(function (e) { return !enAcciones[e.id]; }).forEach(function (e) {
      out.push(fila({ agente: e.agente, titulo: e.titulo, sub: (e.agente ? nombre(e.agente) + ' · ' : '') + 'para revisar · ' + App.hace(e.creada),
        abrir: function () { App.Entregables.abrir(e.id); }, boton: { texto: 'Revisar', accion: function () { App.Entregables.abrir(e.id); } } }));
    });
    var faltan = Math.max(0, (rev.total || 0) - (rev.entregas || []).length);
    if (faltan) out.push(h('button.hoy-mas', { type: 'button', onclick: aBandeja }, 'Ver ' + plural(faltan, 'entrega más', 'entregas más') + ' en la Bandeja'));
    return out;
  }

  var trabajando = null;
  function filasTrabajando() {
    var out = [], r = App.E.reunion;
    if (r && (r.estado === 'en_curso' || r.estado === 'esperando')) {
      out.push(fila({ marca: h('span.hoy-vivo'), titulo: r.estado === 'en_curso' ? 'Reunión en curso' : 'Reunión: te esperan',
        sub: (r.agentes || []).map(nombre).join(', '), abrir: function () { App.Reunion.ver(r.id); } }));
    }
    var act = App.E.actividad || {};
    Object.keys(act).forEach(function (id) {
      if (r && r.estado === 'en_curso' && (r.agentes || []).indexOf(id) >= 0) return;   // ya está en la fila de la reunión
      var t = act[id] || {};
      var frenado = perms().some(function (x) { return x.agente === id; });
      /* con conversación (una tarea, un encargo, una charla): se abre esa, en vivo; si no (una reunión), la del agente */
      out.push(fila({ agente: id, titulo: nombre(id), sub: frenado ? 'Esperando tu permiso' : t.tarea || 'Trabajando', abrir: function () { if (t.sid) App.Agente.abrirSesion(id, t.sid); else App.Agente.abrir(id); } }));
    });
    /* lo que está en marcha o frenado, igual que en la Bandeja: flujos en curso, esperas entre agentes y bloqueos */
    var p = datos.parte || {}, P = App.Parte || {}, dias = P.diasTxt || function (d) { return Math.round(d) + ' d'; };
    var esperas = p.esperas || [], porId = {};
    esperas.forEach(function (x) { porId[String(x.id)] = x; });
    (p.flujos || []).forEach(function (f) {
      var ver = function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); };
      out.push(fila({ agente: f.quien, marca: App.agente(f.quien) ? null : h('span.hoy-cara.hoy-ico', App.icono('flujo')), titulo: f.nombre || f.flujoNombre,
        sub: 'Paso ' + (f.paso + 1) + (f.pasoNombre ? ': ' + f.pasoNombre : '') + (f.dias > 1 ? ' · trabado hace ' + dias(f.dias) : ''), abrir: ver }));
    });
    esperas.forEach(function (x) {
      var estado = x.estado === 'lista' ? 'ya llegó, falta relanzar' : x.estado === 'relanzada' ? 'haciendo la versión completa' : (x.vencida ? 'vencida hace ' + dias(x.dias) : App.hace(x.creada));
      out.push(fila({ agente: x.agente, marca: App.agente(x.agente) ? null : h('span.hoy-cara.hoy-ico', App.icono('reloj')),
        titulo: (x.agenteNombre || nombre(x.agente)) + ' espera a ' + (x.esperaANombre || nombre(x.esperaA)), sub: x.que + ' · ' + estado,
        abrir: function () { if (P.abrirEsperaDe) P.abrirEsperaDe(x); } }));
    });
    (p.bloqueos || []).forEach(function (b) {
      out.push(fila({ marca: h('span.hoy-cara.hoy-ico', App.icono(b.tipo === 'corrida' ? 'flujo' : b.tipo === 'espera' ? 'reloj' : 'cerrar')), titulo: b.texto,
        sub: typeof b.dias === 'number' ? 'Frenado hace ' + dias(b.dias) : null, abrir: function () { if (P.abrirBloqueo) P.abrirBloqueo(b, porId); } }));
    });
    return out;
  }
  /* el pie de la Bandeja, igual acá: el informe del día (lleva a Actividad) y el historial de entregas */
  function enlaces() {
    var P = App.Parte || {};
    return h('div.hoy-enlaces',
      h('button.enlace', { type: 'button', onclick: function () { if (P.irActividad) P.irActividad(); } }, P.resumenPaso ? P.resumenPaso((datos.parte || {}).paso) : 'Ver actividad'),
      h('button.enlace', { type: 'button', onclick: function () { if (P.verEntregas) P.verEntregas(''); } }, 'Todos los entregables'));
  }
  function pintarTrabajando() {
    if (!visible() || plegada || !trabajando) return;
    var nuevo = grupo('Trabajando ahora', 0, filasTrabajando()) || h('section.hoy-grupo.oculto');
    trabajando.replaceWith(nuevo); trabajando = nuevo;
    pintarCab();
  }

  /* la hora, y arriba en chico el día si no es hoy («mañana», «mar») */
  function hora(iso) {
    var d = new Date(iso); if (isNaN(d)) return h('span.hoy-hora');
    var hoy = new Date(), hh = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    var man = new Date(hoy.getTime() + 86400000);
    var dia = d.toDateString() === hoy.toDateString() ? null : d.toDateString() === man.toDateString() ? 'mañana' : d.toLocaleDateString('es', { weekday: 'short' });
    return h('span.hoy-hora', dia ? h('small', dia) : null, h('b', hh));
  }
  function filasMasTarde() {
    var prox = ((datos.parte || {}).proximas || []).slice(0, 4);
    return prox.map(function (t) {
      return fila({ agente: t.agente, marca: hora(t.cuando), titulo: t.nombre || t.tarea, sub: t.agente ? nombre(t.agente) : null,
        abrir: t.agente ? function () { App.Agente.verTarea(t.tarea); } : null });
    });
  }

  /* ---------------- pintar ---------------- */
  var nEsperan = 0;
  function pintarCab() {
    var n = nEsperan, act = Object.keys(App.E.actividad || {}).length;
    var fecha = new Date().toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
    var np = perms().length, resumen = [];
    if (np) resumen.push(plural(np, 'pedido de permiso', 'pedidos de permiso'));
    if (n - np > 0) resumen.push(plural(n - np, 'cosa te espera', 'cosas te esperan'));
    if (act) resumen.push(plural(act, 'trabajando', 'trabajando'));
    App.add(App.vaciar(cab), plegada
      /* plegada: una píldora horizontal; toda ella despliega. Sin nada pendiente ni nadie trabajando, un tilde */
      ? h('button.hoy-desplegar', { type: 'button', title: 'Mostrar Hoy' + (resumen.length ? ' · ' + resumen.join(' · ') : datos.parte ? ' · todo al día' : ''),
          'aria-expanded': 'false', onclick: function () { plegar(false); } },
          h('span.hoy-etiqueta', 'Hoy'),
          h('span.hoy-estado',
            np ? h('span.hoy-escudo', App.icono('escudo')) : null,
            n - np > 0 ? h('span.insignia.aviso', String(n - np)) : null,
            act ? h('span.hoy-vivo') : null,
            !n && !act && datos.parte ? h('span.hoy-al-dia', App.icono('ok')) : null),
          h('span.hoy-chevron', App.icono('flecha')))
      : [h('h3', 'Hoy'), h('small', fecha), h('button.btn.fantasma.icono.hoy-plegar', { type: 'button', title: 'Plegar', 'aria-expanded': 'true', onclick: function () { plegar(true); } }, App.icono('flecha'))]);
  }
  function pintar() {
    if (!visible()) return;
    App.vaciar(cuerpo);
    trabajando = null;
    var esperan = filasEsperan();
    nEsperan = esperan.filter(function (x) { return x.classList.contains('hoy-fila'); }).length + perms().length;
    if (!plegada) {
      var gE = grupo('Te esperan', nEsperan - perms().length, esperan);
      if (gE) gE.classList.add('esperan');
      var bp = bloquePermisos();
      if (bp) App.add(cuerpo, bp);
      trabajando = grupo('Trabajando ahora', 0, filasTrabajando()) || h('section.hoy-grupo.oculto');
      App.add(cuerpo,
        gE || (bp ? null : h('div.hoy-vacio', App.icono('ok'), h('b', datos.parte ? 'Todo al día' : 'Trayendo lo de hoy…'), datos.parte ? h('span', 'Cuando alguien te entregue algo o te pida permiso, aparece acá.') : null)),
        trabajando,
        grupo('Más tarde', 0, filasMasTarde()),
        datos.parte ? enlaces() : null);
    }
    pintarCab();
  }

  /* ---------------- celular: la píldora y su hoja ---------------- */
  var pil = null, hojaM = null;
  function montarMovil(app) {
    if (!App.movil || pil) return;
    pil = h('button.hoy-pildora.oculto', { type: 'button', onclick: abrirHoja });
    app.appendChild(pil);
    if (App.on) {
      App.on('actividad', function () { traer(); pintarMovil(); });
    }
    window.addEventListener('hashchange', function () { setTimeout(pintarMovil, 0); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) traer(true); });
    setInterval(function () { if (!document.hidden) traer(true); }, 60000);
    traer(true);
  }
  /* cuántas cosas te esperan (permisos incluidos), con las mismas cuentas que la columna */
  function cuantosEsperan() {
    return filasEsperan().filter(function (x) { return x.classList.contains('hoy-fila'); }).length + perms().length;
  }
  function pintarMovil() {
    if (!pil) return;
    var app = App.dom && App.dom.app;
    var act = Object.keys(App.E.actividad || {}), n = datos.parte || datos.pend ? cuantosEsperan() : perms().length;
    var enBandeja = app && app.getAttribute('data-seccion') === 'bandeja';
    pil.classList.toggle('oculto', enBandeja || (!act.length && !n));
    if (hojaM) pintarHoja();
    if (pil.classList.contains('oculto')) return;
    var partes = [];
    if (act.length) partes.push(h('span', plural(act.length, 'trabajando', 'trabajando')));
    if (act.length && n) partes.push(h('span.hoy-pil-sep', '·'));
    if (n) partes.push(h('span.hoy-pil-espera', plural(n, 'te espera', 'te esperan')));
    App.add(App.vaciar(pil),
      act.length ? h('span.hoy-vivo') : null,
      act.length ? h('span.hoy-pil-caras', act.slice(0, 3).map(function (id) { return cara(id); })) : null,
      partes, h('span.hoy-pil-flecha', App.icono('flechaArriba')));
    pil.title = 'Hoy · ' + pil.textContent;
  }
  function abrirHoja() {
    if (hojaM) return;
    hojaM = App.hoja({ titulo: 'Hoy', ancho: 420, sinPie: true, clase: 'hoja-hoy', alCerrar: function () { hojaM = null; } });
    pintarHoja();
    traer(true);
  }
  function pintarHoja() {
    var c = hojaM.cuerpo, np = perms().length;
    var esperan = filasEsperan();
    if (np) esperan.unshift(fila({ marca: h('span.hoy-cara.hoy-ico', App.icono('escudo')), titulo: plural(np, 'pedido de permiso', 'pedidos de permiso'),
      sub: perms().map(function (x) { return nombre(x.agente); }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', '),
      abrir: irBandeja, boton: { texto: 'Ver', primario: true, accion: irBandeja } }));
    var n = esperan.filter(function (x) { return x.classList.contains('hoy-fila'); }).length;
    var gE = grupo('Te esperan', n, esperan), gT = grupo('Trabajando ahora', 0, filasTrabajando());
    App.add(App.vaciar(c),
      gE || (gT ? null : h('div.hoy-vacio', App.icono('ok'), h('b', datos.parte ? 'Todo al día' : 'Trayendo lo de hoy…'))),
      gT,
      grupo('Más tarde', 0, filasMasTarde()),
      datos.parte ? enlaces() : null);
    /* tocar una fila te lleva a otra pantalla: la hoja se cierra para que se vea */
    c.querySelectorAll('.hoy-fila.tocable, .hoy-fila .btn, .hoy-enlaces .enlace, .hoy-mas').forEach(function (el) {
      el.addEventListener('click', function () { if (hojaM) hojaM.cerrar(); });
    });
  }
  function irBandeja() { if (hojaM) hojaM.cerrar(); aBandeja(); }

  return { montar: montar, montarMovil: montarMovil, ancho: ancho, recargar: function () { traer(true); }, muestraPermisos: visible, permisos: permisos };
})();
