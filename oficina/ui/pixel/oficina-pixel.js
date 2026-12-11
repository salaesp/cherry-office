/* La oficina en pixel art isométrico (App.Oficina: iniciar, construir, actividad, faros, reunion, pieza, muro,
   enfocar…); el resto de la app la maneja solo por esta interfaz.
   Usa N (pixel/nucleo.js), M (pixel/muebles.js), drawChar (pixel/personajes.js) y App.Pixel (pixel/avatar.js). */
window.App = window.App || {};
App.Oficina = (function () {
  'use strict';
  if (!window.N || !window.M || !window.drawChar) return null;
  var R = Math.round, S = N.S, WH = 46, WHI = 13, WT = .2, PROF = 6, PAS = 1.6, LAT = 1.4;
  var iso = N.iso, up = N.up, box = N.box, poly = N.poly, L = N.L, px = N.px, rect = N.rect, disc = N.disc, quad = N.quad, rng = N.rng, shade = N.shade;
  var reducido = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- estado del módulo ---------- */
  var cont = null, vista = null, vc = null, capa = null, mundo = null, g = null, W = 800, H = 600, FX = 20, FY = 14;
  var cbAgente = function () {}, cbLugar = function () {}, cbPasar = null;
  var salas = [], pasillos = [], tramosFila = [], items = [], luces = [], EST = null, figs = {}, orden = [], puestos = {}, sillasReu = [], spotsOcio = [], mesasPing = [], recepcion = null, despacho = null, bandeja = null, recepcionYo = null, cafeYo = null, puestoBib = null, corcho = null;
  /* el bibliotecario de la memoria: vive detrás del mostrador de la Biblioteca; con la tablet en la mano mientras ordena
     la memoria y con un aviso encima si hay algo para decidir. El estado lo manda la Biblioteca (App.Biblioteca.vigilarEstado) */
  var BIB_ID = '__bibliotecario', bibDatos = { corriendo: false, pendientes: 0 };
  var BIB_AVATAR = { semilla: 'bibliotecario', pxPelo: 'rodete', colorPelo: '#9a9a9a', pxArriba: 'traje', colorTorso: '#5b4a3a' };
  var trabajo = {}, faroDe = {}, ocupados = {}, elegido = null, reunionActual = { ids: [], quien: null }, muroDatos = { entregas: [], sinRevisar: 0 }, novDatos = { sinVer: 0 };
  var piezas = [], etiquetas = [], etqSalas = [], etqBandeja = null, etqReunion = null, etqNovedades = null, reunionEspera = false, hover = null, pausado = false, oficinaNombre = '', deptoColor = {};
  var FASE = null, LUZ = 0, T = 0, ultimoTick = 0, ultimoRevisar = 0, ultimo = 0, raf = 0, dormido = 0, sucio = true;

  /* ---------- luz según la hora ---------- */
  var FASES = [
    { k: 'noche', desde: 0, tint: '#4a5185', glow: 1, sky: '#22305a', noche: true },
    { k: 'amanecer', desde: 5.5, tint: '#d6b2c6', glow: .5, sky: '#f4b8a8' },
    { k: 'manana', desde: 7.5, tint: '#fff4e4', glow: 0, sky: '#a6dcf0' },
    { k: 'mediodia', desde: 11, tint: null, glow: 0, sky: '#a6dcf0' },
    { k: 'tarde', desde: 16, tint: '#ffe4c0', glow: 0, sky: '#f6d49c' },
    { k: 'atardecer', desde: 18.5, tint: '#e9aa8c', glow: .45, sky: '#f0906a' },
    { k: 'anochecer', desde: 20, tint: '#7c74aa', glow: .8, sky: '#4a3f7a' },
    { k: 'noche', desde: 21, tint: '#4a5185', glow: 1, sky: '#22305a', noche: true }];
  function fase() { var d = new Date(), h = d.getHours() + d.getMinutes() / 60, f = FASES[0]; FASES.forEach(function (x) { if (h >= x.desde) f = x; }); return f; }

  /* ---------- colocación ---------- */
  var ALTO_MU = { biblioteca: 22, heladera: 26, expendedora: 26, arcade: 22, dispensador: 16, lamparaPie: 22, tvPie: 20, mostrador: 13, mesada: 11, archivero: 13, muebleBajo: 10,
    escritorio: 12, escritorioDoble: 18, escritorioL: 16, mesaReunion: 10, sillon2: 10, sillon1: 10, impresora: 14, sillaVisita: 10, banqueta: 7, mesaAlta: 11, pingpong: 9, mesaLectura: 10 };
  function hu(n, o) { return M.huellaDe ? M.huellaDe(n, o || {}) : ((M.huella && M.huella[n]) || { w: 1, d: 1 }); }
  function put(n, x, y, o) {
    o = o || {}; var h = hu(n, o), al = n === 'planta' ? ({ alta: 30, mediana: 20, chica: 10 }[o.tipo] || 20) : (ALTO_MU[n] || 10);
    // con funciones en las opciones (los monitores de un escritorio) depende del estado de los agentes: se dibuja siempre
    var vivo = Object.keys(o).some(function (k) { return typeof o[k] === 'function'; });
    if (n === 'lamparaPie') luces.push({ x: x + h.w / 2, y: y + h.d / 2, z: 20, r: 1.6 });
    items.push({ b: [x, y, x + h.w, y + h.d, al], d: x + h.w / 2 + y + h.d / 2, vivo: vivo, det: true, f: function (t) { if (M[n]) M[n](x, y, conT(t, o)); } });
    return h;
  }
  /* una función que recibe t es animada; sin parámetros es fija y se guarda como sprite */
  function at(d, f, b) { items.push({ d: d, f: f, b: b, vivo: f.length > 0 }); }
  function atDecor(d, f, b) { items.push({ d: d, f: f, b: b, det: true }); }
  /* opciones de un mueble con t de solo lectura: si el mueble la lee, es animado y no se guarda como sprite */
  var leyoT = false;
  function conT(t, o) { var r = Object.assign({ luz: LUZ }, o); Object.defineProperty(r, 't', { get: function () { leyoT = true; return t; }, enumerable: true, configurable: true }); return r; }
  var ZOCALO = '#a48862', PARED = { t: '#f6efe3', l: '#e8dcc8', r: '#d4c6ae' }, MARCO = { t: '#a3815f', l: '#8f6f51', r: '#7a5d43' };
  var ANCHO = { pizarra: 1.4, corcho: 1, cuadro: .5, reloj: .5, tv: 1, tablero: 1.4, pantallaPared: 1, diploma: .45, mapa: 1.2, fotos: 1.1, arte: .7 };
  function tramos(u0, u1, huecos) {
    var cortes = [u0, u1]; huecos.forEach(function (h) { cortes.push(h[0], h[1]); }); for (var u = Math.ceil(u0 * 2) / 2; u < u1; u += .5) cortes.push(u);
    var cs = cortes.map(function (c) { return R(c * 1000) / 1000; }).filter(function (c, i, a) { return a.indexOf(c) === i && c >= u0 && c <= u1; }).sort(function (p, q) { return p - q; }), out = [];
    for (var i = 0; i + 1 < cs.length; i++) { var a = cs[i], b = cs[i + 1], m = (a + b) / 2; if (b - a < .005) continue; if (huecos.some(function (h) { return m > h[0] && m < h[1]; })) continue; out.push([a, b]); }
    return out;
  }
  function paredX(y, x0, x1, huecos, decor) {
    tramos(x0, x1, huecos).forEach(function (s) { at((s[0] + s[1]) / 2 + y + WT / 2, function () { box(s[0], y, s[1] - s[0], WT, 0, WHI, PARED); N.panelX(s[0], s[1], y + WT, 0, 1.4, ZOCALO); }, [s[0], y, s[1], y + WT, WHI]); });
    huecos.forEach(function (h) {
      at(h[0] + y + WT / 2, function () { box(h[0] - .04, y, .04, WT + .03, 0, WHI - 2, MARCO); }, [h[0] - .04, y, h[0], y + WT + .03, WHI]);
      at(h[1] + y + WT / 2, function () { box(h[1], y, .04, WT + .03, 0, WHI - 2, MARCO); }, [h[1], y, h[1] + .04, y + WT + .03, WHI]);
    });
    (decor || []).forEach(function (dc) { var fn = dc[0], u = dc[1], z = dc[2], o = dc[3] || {}, w = o.w || ANCHO[fn] || .6;
      atDecor(u + w + .3 + y + WT, function (t) { if (M.pared && M.pared[fn]) M.pared[fn]('x', u, y + WT, z, conT(t, o)); }, [u, y + WT, u + w, y + WT + .03, WHI]); });
  }
  function paredY(x, y0, y1, decor, huecos) {
    huecos = huecos || [];
    tramos(y0, y1, huecos).forEach(function (s) { at(x + WT / 2 + (s[0] + s[1]) / 2, function () { box(x, s[0], WT, s[1] - s[0], 0, WHI, PARED); N.panelY(s[0], s[1], x + WT, 0, 1.4, ZOCALO); }, [x, s[0], x + WT, s[1], WHI]); });
    huecos.forEach(function (h) {
      at(x + WT / 2 + h[0], function () { box(x, h[0] - .04, WT + .03, .04, 0, WHI - 2, MARCO); }, [x, h[0] - .04, x + WT + .03, h[0], WHI]);
      at(x + WT / 2 + h[1], function () { box(x, h[1], WT + .03, .04, 0, WHI - 2, MARCO); }, [x, h[1], x + WT + .03, h[1] + .04, WHI]);
    });
    (decor || []).forEach(function (dc) { var fn = dc[0], u = dc[1], z = dc[2], o = dc[3] || {}, w = o.w || ANCHO[fn] || .6;
      atDecor(x + WT + u + w + .3, function (t) { if (M.pared && M.pared[fn]) M.pared[fn]('y', u, x + WT, z, conT(t, o)); }, [x + WT, u, x + WT + .03, u + w, WHI]); });
  }

  /* ---------- planta: se arma con los departamentos y agentes de la oficina ---------- */
  function anchoDepto(n) { return Math.max(4.6, 2.5 + Math.ceil(Math.max(n, 1) / 2) * 1.75); }
  function planificar(oficina, perfil) {
    var deptos = (oficina.departamentos || []).slice(), ag = oficina.agentes || [];
    /* quien atiende la secretaría (departamento «recepcion», si la oficina no tiene uno con ese id) tiene su despacho
       al lado del tuyo; la recepción queda para el mostrador del Creador y las visitas */
    var enRecepcion = [];
    var porDepto = {}; ag.forEach(function (a) {
      var hay = a.departamento && deptos.some(function (d) { return d.id === a.departamento; });
      if (!hay && a.departamento === 'recepcion') { enRecepcion.push(a); return; }
      var k = hay ? a.departamento : '_sin'; (porDepto[k] = porDepto[k] || []).push(a);
    });
    if (porDepto._sin) deptos.push({ id: '_sin', nombre: 'Sin departamento', color: '#9a9a9a' });
    var juegos = { tipo: 'juegos', nombre: 'Juegos y café', w: 7.6, color: '#d9b86a' };
    var fijas = [
      { tipo: 'direccion', nombre: perfil && perfil.nombre ? 'Despacho de ' + perfil.nombre : 'Tu despacho', w: 4.6, color: '#8fae9a' }];
    if (enRecepcion.length) fijas.push({ tipo: 'secretaria', nombre: 'Secretaría', w: 4.2, color: '#b9a27a', agentes: enRecepcion });
    fijas.push(
      { tipo: 'reunion', nombre: 'Sala de reuniones', w: 6.6, color: '#9c88c0' },
      { tipo: 'biblioteca', nombre: 'Biblioteca', w: 4.6, color: '#b39b7e' });
    var anchoFijas = fijas.reduce(function (s, r) { return s + r.w; }, juegos.w), maxAncho = Math.max(anchoFijas, 22);
    var filas = [fijas], fila = [{ tipo: 'recepcion', nombre: (oficina.nombre || 'Oficina') + ' · Recepción', w: 4.2, color: null }], ancho = 4.2;
    deptos.forEach(function (d) {
      var n = (porDepto[d.id] || []).length, w = anchoDepto(n);
      if (ancho + w > maxAncho && fila.length) { filas.push(fila); fila = []; ancho = 0; }
      fila.push({ tipo: 'depto', depto: d, nombre: d.nombre, w: w, color: d.color, ambiente: d.ambiente || ambientePorPalabras(d), agentes: porDepto[d.id] || [] }); ancho += w;
    });
    filas.push(fila);
    var largoFila = function (f) { return f.reduce(function (s, r) { return s + r.w; }, 0); };
    /* no hay espacios comunes: Juegos y café va al final de la fila que más hueco deja y se estira hasta el borde
       (cuanto más ancha, más rincones para descansar). En las otras filas, lo que falta se reparte entre sus salas */
    var largos = filas.map(largoFila), tope = Math.max.apply(null, largos), fJuegos = 0;
    largos.forEach(function (l, i) { if (tope - l > tope - largos[fJuegos] + .01) fJuegos = i; });
    filas[fJuegos].push(juegos);
    var maxFila = Math.max.apply(null, filas.map(largoFila));
    filas.forEach(function (f, i) {
      var falta = maxFila - largoFila(f);
      if (i === fJuegos || falta <= 0) return;
      var total = largoFila(f); f.forEach(function (r) { r.w += falta * r.w / total; });
    });
    FX = LAT + maxFila;
    /* las filas van de a dos, enfrentadas, con un solo pasillo en el medio: la de arriba con las puertas abajo y la de
       abajo con las puertas arriba. Si sobra una fila (cantidad impar), mira hacia arriba a un pasillo propio, así la
       oficina termina en salas y no en un pasillo que solo sirve para llegar a ellas. Con una sola fila, pasillo abajo */
    var n = filas.length, y = 0;
    var arriba = function (i) { return i % 2 === 1 || (i === n - 1 && n > 1); };
    salas = []; pasillos = []; tramosFila = [];
    filas.forEach(function (f, i) {
      var norte = arriba(i), pY;
      if (norte) { pasillos.push([y, y + PAS]); pY = y + PAS / 2; y += PAS; }
      var y0 = y, x = LAT; y += PROF;
      if (!norte) { if (arriba(i + 1) && i + 1 < n) pY = y + PAS / 2; else { pasillos.push([y, y + PAS]); pY = y + PAS / 2; y += PAS; } }
      tramosFila.push([y0, y0 + PROF]);
      f.forEach(function (r) { r.r = [x, y0, x + r.w, y0 + PROF]; r.fila = i; r.norte = norte; r.puerta = { x: x + r.w - .8 }; r.pasilloY = pY; x += r.w; salas.push(r); });
      // la última sala de cada fila llega hasta el borde derecho
      var ult = f[f.length - 1]; ult.r[2] = FX; ult.w = FX - ult.r[0]; ult.puerta.x = FX - .8;
    });
    FY = y;
  }

  /* ---------- muebles de cada sala ---------- */
  function amueblar(perfil) {
    items = []; luces = []; puestos = {}; sillasReu = []; spotsOcio = []; mesasPing = []; recepcion = null; despacho = null; bandeja = null; recepcionYo = null; cafeYo = null; puestoBib = null; corcho = null; if (pisos) delete pisos.zonas;
    var filas = {}; salas.forEach(function (s) { (filas[s.fila] = filas[s.fila] || []).push(s); });
    Object.keys(filas).forEach(function (k) {
      var f = filas[k], y0 = f[0].r[1], norte = f[0].norte;
      /* pared norte (si hay un pasillo arriba; la fila 0 apoya en la pared exterior y una fila pegada a la de arriba
         comparte su pared sur) y pared sur; las puertas, en la que da al pasillo de la fila */
      var huecos = f.map(function (s) { return [s.puerta.x - .45, s.puerta.x + .45]; }); huecos.push([0, LAT]);
      if (norte) paredX(y0 - WT, 0, FX, huecos);
      paredX(y0 + PROF - WT, 0, FX, norte ? [[0, LAT]] : huecos);
      // paredes entre salas, y la del pasillo lateral
      // la recepción tiene un hueco hacia la entrada de la oficina (la puerta de vidrio de la pared de afuera)
      /* en la recepción, al lado de la puerta de vidrio, el corcho de Novedades (lo último que entró a la oficina) */
      if (f[0].tipo === 'recepcion') corcho = { u: y0 + 3.5, w: 1.2, z: 4, h: 8 };
      paredY(LAT - WT, y0, y0 + PROF - WT, f[0].tipo === 'depto' ? decorPared(f[0]) : f[0].tipo === 'recepcion' ? [['corcho', corcho.u, corcho.z, { w: corcho.w }]] : [], f[0].tipo === 'recepcion' ? [entradaDe(f[0])] : []);
      f.forEach(hojaPuerta);
      f.forEach(function (s, j) { if (j > 0) paredY(s.r[0] - WT, y0, y0 + PROF - WT, decorPared(s)); else if (s.tipo !== 'recepcion') decorPrimera(s); });
    });
    /* pasillos: una planta chica o un tacho cada tanto, pegados a la pared de arriba y lejos de las puertas de los dos
       lados; la franja del medio queda libre para caminar */
    pasillos.forEach(function (p) {
      var puertas = salas.filter(function (s) { return Math.abs(s.pasilloY - (p[0] + p[1]) / 2) < 1e-6; }).map(function (s) { return s.puerta.x; });
      for (var x = LAT + .6, k = 0; x < FX - .5; x += 3.6, k++) { if (puertas.some(function (px) { return Math.abs(x - px) < 1; })) continue; put(k % 2 ? 'tacho' : 'planta', x, p[0] + .12, { tipo: 'chica' }); }
    });
    salas.forEach(function (s) { ({ direccion: salaDireccion, reunion: salaReunion, biblioteca: salaBiblioteca, juegos: salaJuegos, recepcion: salaRecepcion, secretaria: salaSecretaria, depto: salaDepto }[s.tipo])(s, perfil); });
    EST = null;
  }
  function decorPared(s) { var y0 = s.r[1]; return s.tipo === 'reunion' ? [['pizarra', y0 + 1.4, 3]] : s.tipo === 'depto' ? paredAmbiente(s) : s.tipo === 'direccion' ? [['cuadro', y0 + 2.2, 5, { color: '#4a80c6' }]] : s.tipo === 'secretaria' ? [['cuadro', y0 + 2.6, 5, { color: '#c47a4a' }]] : []; }
  /* ---------- ambientes de los departamentos ----------
     El backend (ambientes.ts) elige uno con un modelo chico a partir del nombre y la misión, o la persona lo elige a mano.
     Mientras no hay respuesta (o si falla), se adivina por palabras del nombre. Cambia la pared y un mueble del fondo;
     la alfombra sigue siendo del color del departamento. */
  var PALABRAS_AMBIENTE = [
    ['atencion', /soporte|atencion|cliente|ayuda|posventa|help ?desk|call/],
    ['comercial', /venta|comercial|negocio|cuenta|sales/],
    ['tecnologia', /desarroll|sistema|\bit\b|tecnolog|software|ingenier|producto|dev|program|web/],
    ['creativo', /diseno|marketing|contenido|comunicacion|redes|creativ|publicidad|arte|prensa|marca/],
    ['finanzas', /administra|contab|finanza|cobranza|impuesto|tesorer|factura|pago/],
    ['legal', /legal|abogad|contrato|juridic|compliance/],
    ['operaciones', /operacion|logistic|compra|deposito|produccion|proveedor|stock|envio/],
    ['personas', /rrhh|recursos humanos|persona|cultura|busqueda|talento|capacitacion|seleccion/],
    ['datos', /analisis|dato|metrica|investigacion|estadistic|\bbi\b|reporte/]
  ];
  function ambientePorPalabras(d) {
    var t = (String(d.nombre || '') + ' ' + String(d.mision || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (var i = 0; i < PALABRAS_AMBIENTE.length; i++) if (PALABRAS_AMBIENTE[i][1].test(t)) return PALABRAS_AMBIENTE[i][0];
    return 'general';
  }
  function paredAmbiente(s) {
    var y0 = s.r[1];
    return ({
      comercial: [['tablero', y0 + 1.2, 3, { modo: 'ventas' }], ['cuadro', y0 + 3.8, 5, { color: s.color }]],
      tecnologia: [['pantallaPared', y0 + 1.0, 5, { modo: 'codigo' }], ['tablero', y0 + 2.6, 3, { modo: 'kanban' }]],
      creativo: [['corcho', y0 + 1.1, 4], ['arte', y0 + 2.9, 5], ['arte', y0 + 3.9, 6, {}]],
      finanzas: [['tablero', y0 + 1.2, 3, { modo: 'numeros' }], ['reloj', y0 + 3.8, 7]],
      legal: [['diploma', y0 + 1.2, 6], ['diploma', y0 + 1.9, 6], ['diploma', y0 + 2.6, 6], ['cuadro', y0 + 3.8, 5, { color: s.color }]],
      atencion: [['pantallaPared', y0 + 1.2, 5, { modo: 'tickets' }], ['reloj', y0 + 3.0, 7], ['cuadro', y0 + 3.9, 5, { color: s.color }]],
      operaciones: [['mapa', y0 + 1.1, 4], ['tablero', y0 + 2.9, 3, { modo: 'kanban' }]],
      personas: [['fotos', y0 + 1.1, 4], ['cuadro', y0 + 3.0, 5, { color: '#f39ab0' }], ['cuadro', y0 + 3.8, 5, { color: s.color }]],
      datos: [['pantallaPared', y0 + 1.0, 5, { modo: 'dash' }], ['tablero', y0 + 2.6, 3, { modo: 'dispersion' }]],
      general: [['pizarra', y0 + 1.2, 3], ['cuadro', y0 + 3.8, 5, { color: s.color }]]
    })[s.ambiente] || [];
  }
  function decorPrimera(s) {
    /* tu despacho: reloj con la hora real. Lee t para quedar animado (no se graba como sprite) y así sigue la hora */
    if (s.tipo === 'direccion') { var y0 = s.r[1]; atDecor(LAT + y0 + 2.2, function (t) { var o = conT(t, {}); void o.t; M.pared.reloj('y', y0 + 1.5, LAT, 7, o); }, [LAT, y0 + 1.5, LAT + .03, y0 + 2, WHI]); }
  }
  /* puerta de cada sala: la hoja abierta hacia adentro, del lado izquierdo del hueco (del derecho la tapa la pared de
     adelante). Se camina por el medio del hueco (salida(): x = puerta.x) y los pasillos de adentro quedan a más de
     una baldosa de la pared de la puerta, así que nadie la cruza */
  function hojaPuerta(s) {
    var x = s.puerta.x - .45;
    if (s.norte) {   // pared de arriba: la hoja va desde la pared hacia la sala y se ve entera
      var yn = s.r[1];
      at(x + yn + .41, function () { box(x, yn, .05, .82, 0, WHI - 1.5, { t: '#d9a46c', l: '#c48d55', r: '#a06d3d', o: N.OUT });
        var p = up(iso(x + .05, yn + .7), 6); px(p[0], p[1], '#f2d27a'); px(p[0] + 1, p[1], '#f2d27a'); }, [x, yn, x + .05, yn + .82, WHI - 1.5]);
      return;
    }
    var y = s.r[3] - WT;
    at(x + y - .4, function () { box(x, y - .82, .05, .82, 0, WHI - 1.5, { t: '#d9a46c', l: '#c48d55', r: '#a06d3d', o: N.OUT });
      var p = up(iso(x + .05, y - .7), 6); px(p[0], p[1], '#f2d27a'); px(p[0] + 1, p[1], '#f2d27a'); }, [x, y - .82, x + .05, y, WHI - 1.5]);
  }
  function entradaDe(s) { return [s.r[1] + 1.7, s.r[1] + 2.9]; }
  /* cartel con el nombre de la oficina en la recepción: letras de 3×5 inclinadas como la pared */
  var FUENTE = { A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010', Z: '111001010100111', ' ': '000000000000000',
    0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111' };
  function textoCartel(nombre, ancho) {   // ancho en baldosas; cada letra ocupa 8 px (3 puntos de 2 px y uno de aire)
    var t = String(nombre || '').toUpperCase().normalize('NFD').replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    return t.slice(0, Math.max(0, Math.floor((ancho * 12 * S - 6) / 8))).trim();
  }
  function cartelNombre(u0, wall, z0, texto) {
    var e = 2, w = ((texto.length * 4 - 1) * e + 8) / (12 * S);
    box(u0, wall, w, .03, z0, 8, { t: '#3a3c46', l: '#2a2b33', r: '#1f2026', o: N.OUT });
    var o = up(iso(u0, wall + .03), z0 + 6.4);
    for (var i = 0; i < texto.length; i++) { var gl = FUENTE[texto[i]] || FUENTE[' '];
      for (var k = 0; k < 15; k++) if (gl[k] === '1') { var cx = 4 + (i * 4 + k % 3) * e, cy = Math.floor(k / 3) * e; rect(o[0] + cx, o[1] + cy + R(cx / 2), e, e + 1, '#f2c14e'); } }
  }
  function silla(p, mira) { at(p.x + p.y + (mira === '+y' ? -.15 : .12), function () { M.sillaOficina(p.x - .2, p.y - .2, { mira: mira }); }, [p.x - .2, p.y - .2, p.x + .2, p.y + .2, 10]); }
  var EST_MON = { pensando: 'pensando', leyendo: 'herramienta', buscando: 'herramienta', consultando: 'herramienta', escribiendo: 'trabajando', trabajando: 'trabajando', armando: 'trabajando' };
  function estadoMonitor(id) { if (!id) return 'inactivo'; if (faroDe[id] === 'error') return 'error'; var t = trabajo[id]; return t ? (EST_MON[t.estado] || 'trabajando') : 'inactivo'; }
  function salaDepto(s) {
    var x0 = s.r[0], y0 = s.r[1], ag = s.agentes || [], n = Math.ceil(Math.max(ag.length, 1) / 2);
    for (var i = 0; i < n; i++) islaDoble(x0 + .9 + i * 1.75, y0 + 2.3, ag[i * 2], ag[i * 2 + 1], s);
    put('planta', x0 + .3, y0 + .35, { tipo: 'alta' });
    put('muebleBajo', x0 + .25, y0 + 4.3, { mira: '+x' });
    if (s.w > 6) put('planta', s.r[2] - (s.norte ? 2.2 : 1.6), y0 + .35, { tipo: 'mediana' });   // con la puerta arriba, lejos del hueco
    /* el mueble del ambiente va contra la pared del fondo, detrás de las islas (entra en cualquier sala y no corta el
       camino a la puerta); tacho al lado del mueble bajo y una planta chica en la esquina */
    var xi = x0 + 1.0;
    ({
      comercial: function () { put('vitrina', xi, y0 + .2, { mira: '+y' }); },
      tecnologia: function () { put('rack', xi, y0 + .2, { mira: '+y' }); put('rack', xi + .55, y0 + .2, { mira: '+y' }); },
      creativo: function () { put('caballete', xi + .1, y0 + .3, {}); put('puff', xi + .8, y0 + .35, { color: '#f2b84b' }); },
      finanzas: function () { put('cajaFuerte', xi, y0 + .2, { mira: '+y' }); put('archivero', xi + .55, y0 + .2, { mira: '+y' }); },
      legal: function () { put('muebleBajo', xi, y0 + .15, { mira: '+y', w: .8 }); at(xi + .4 + y0 + .4 + .01, function () { M.balanza(xi + .4, y0 + .37); }, [xi + .3, y0 + .3, xi + .5, y0 + .45, 14]); put('expedientes', xi + .95, y0 + .2, {}); },
      atencion: function () { put('dispensador', xi + .1, y0 + .25, {}); put('archivero', xi + .6, y0 + .2, { mira: '+y' }); },
      operaciones: function () { put('cajas', xi, y0 + .2, {}); put('impresora', xi + .75, y0 + .25, { mira: '+y' }); },
      personas: function () { put('sillon1', xi, y0 + .25, { mira: '+y', color: '#d9785f' }); put('planta', xi + .75, y0 + .3, { tipo: 'mediana' }); },
      datos: function () { put('impresora', xi, y0 + .25, { mira: '+y' }); put('archivero', xi + .65, y0 + .2, { mira: '+y' }); },
      general: function () { put('impresora', xi, y0 + .25, { mira: '+y' }); put('archivero', xi + .65, y0 + .2, { mira: '+y' }); }
    }[s.ambiente] || function () {})();
    put('tacho', x0 + .3, y0 + 3.85, {}); put('planta', x0 + .3, y0 + 5.2, { tipo: 'chica' });
  }
  function islaDoble(x, y, a1, a2, s) {
    var h = hu('escritorioDoble', {}), cx = x + h.w / 2, taza = (R(x * 7)) % 3 === 0;
    // el escritorio llama a atras/adelante sin argumentos: la animación sale de T (el cuadro actual)
    // puestos cruzados (atrás a la derecha, adelante a la izquierda): en isométrico así los dos monitores quedan lado a
    // lado; en la misma mitad caían en la misma columna de pantalla y parecían un solo monitor alto
    put('escritorioDoble', x, y, {
      atras: function () { M.monitor(cx - .02, y + .3, { mira: '-y', estado: estadoMonitor(a1 && a1.id), t: T, luz: LUZ, seed: x * 3 }); M.tecladoMouse(cx + .05, y + .1, { mira: '-y' }); if (s.ambiente === 'atencion') M.auriculares(cx + .35, y + .22); if (taza) M.taza(cx - .4, y + .2, { t: T }); },
      adelante: function () { M.monitor(cx - .52, y + h.d - .42, { mira: '+y', estado: estadoMonitor(a2 && a2.id), t: T, luz: LUZ, seed: x * 5 }); M.tecladoMouse(cx - .45, y + h.d - .24, { mira: '+y' }); if (s.ambiente === 'atencion') M.auriculares(cx - .1, y + h.d - .25); if (!taza) M.papeles(cx + .15, y + h.d - .3, {}); }
    });
    var hueco = x + h.w + .32;   // el lado de atrás se alcanza por el pasillo entre islas, no cruzando el escritorio
    [[{ x: cx + .25, y: y - .38 }, '+y', a1], [{ x: cx - .25, y: y + h.d + .38 }, '-y', a2]].forEach(function (q) {
      var p = q[0], mira = q[1], a = q[2]; silla(p, mira);
      if (a) puestos[a.id] = { x: p.x, y: p.y, mira: mira, sala: s, aisle: mira === '+y' ? { x: hueco, y: p.y - .6 } : { x: p.x, y: p.y + .6 } };
    });
  }
  function salaReunion(s) {
    var x0 = s.r[0] + Math.max(0, (s.r[2] - s.r[0] - 6.6) / 2), y0 = s.r[1];   // si la sala se ensanchó, la mesa queda al centro
    put('mesaReunion', x0 + 1.2, y0 + 2.3, { w: 4.0, d: 1.3 });
    for (var i = 0; i < 5; i++) {
      var xs = x0 + 1.6 + i * .8, pn = { x: xs, y: y0 + 1.95 }, ps = { x: xs, y: y0 + 3.98 };
      silla(pn, '+y'); silla(ps, '-y');
      sillasReu.push({ x: pn.x, y: pn.y, mira: '+y', sala: s, aisle: { x: pn.x, y: pn.y - .55 } }, { x: ps.x, y: ps.y, mira: '-y', sala: s, aisle: { x: ps.x, y: ps.y + .55 } });
    }
    put('tvPie', x0 + 5.9, y0 + 2.4, { mira: '-x' }); put('planta', s.r[0] + .3, y0 + .35, { tipo: 'alta' });
    luces.push({ x: x0 + 2.2, y: y0 + 2.9, z: 20, r: 2.2 }, { x: x0 + 3.9, y: y0 + 2.9, z: 20, r: 2.2 });
    at(9999, function () { M.lamparaColgante(x0 + 2.2, y0 + 2.9, { zTecho: 29, luz: LUZ }); M.lamparaColgante(x0 + 3.9, y0 + 2.9, { zTecho: 29, luz: LUZ }); });   // cable corto: no hay techo del que colgar
  }
  function salaDireccion(s, perfil) {
    var x0 = s.r[0], y0 = s.r[1];
    put('escritorio', x0 + 1.2, y0 + 2.4, { mira: '+y' });
    var p = { x: x0 + 1.75, y: y0 + 2.0 }; silla(p, '+y');
    despacho = { x: p.x, y: p.y, mira: '+y', sala: s, perfil: perfil, aisle: { x: x0 + 3.0, y: p.y } };   // entra y sale por detrás del escritorio, sin pisar las sillas de visita
    bandeja = { x: x0 + 1.95, y: y0 + 2.55, sala: s };
    luces.push({ x: x0 + 1.3, y: y0 + 2.8, z: 9, r: 1.3 });
    at(50, function (t) { M.notebook(x0 + 1.35, y0 + 2.5, { mira: '-y' }); dibujarBandeja(); M.lamparaEscritorio(x0 + 1.25, y0 + 2.75, { luz: LUZ }); }, [x0 + 1.2, y0 + 2.4, x0 + 2.3, y0 + 3.0, 16]);
    put('sillaVisita', x0 + 1.5, y0 + 3.4, { mira: '-y' }); put('sillaVisita', x0 + 2.2, y0 + 3.4, { mira: '-y' });
    put('planta', x0 + .3, y0 + .35, { tipo: 'alta' }); put('sillon1', x0 + .3, y0 + 4.6, { mira: '+x', color: '#7a5d8a' }); put('lamparaPie', x0 + .3, y0 + 3.9, {});
  }
  function salaBiblioteca(s) {
    var x0 = s.r[0], y0 = s.r[1];
    put('biblioteca', x0 + .3, y0 + .2, { mira: '+y' }); put('biblioteca', x0 + 1.4, y0 + .2, { mira: '+y' }); put('biblioteca', x0 + .25, y0 + 1.6, { mira: '+x' });
    // el puesto del bibliotecario: estantes al fondo y un mostrador que mira a la puerta; él queda detrás, al lado de los libros
    put('biblioteca', x0 + 2.5, y0 + .2, { mira: '+y' }); put('biblioteca', x0 + 3.5, y0 + .2, { mira: '+y' });
    put('mostrador', x0 + 2.65, y0 + 1.7, { mira: '+y' });
    puestoBib = { x: x0 + 3.4, y: y0 + 1.25, mira: '+y', sit: false, sala: s };
    put('mesaLectura', x0 + 1.4, y0 + 2.8, {}); put('sillaVisita', x0 + 1.6, y0 + 2.35, { mira: '+y' }); put('sillaVisita', x0 + 2.2, y0 + 2.35, { mira: '+y' });
    put('sillon1', x0 + .5, y0 + 4.5, { mira: '+x', color: '#a0644a' }); put('lamparaPie', x0 + .3, y0 + 4.0, {});
    // sentado en la primera silla (centro de su huella de .36), apenas hacia la mesa para que se dibuje después que la silla
    spotsOcio.push({ x: x0 + 1.8, y: y0 + 2.56, mira: '+y', sit: true, sala: s });
  }
  function salaJuegos(s) {
    var x0 = s.r[0], y0 = s.r[1];
    put('mesada', x0 + .4, y0 + .15, { w: 2.6, mira: '+y' });
    at(40, function (t) { M.cafetera(x0 + .7, y0 + .25, { t: t }); }, [x0 + .7, y0 + .25, x0 + .92, y0 + .45, 18]);
    at(40.1, function (t) { M.microondas(x0 + 2.0, y0 + .25, { t: t }); }, [x0 + 2.0, y0 + .25, x0 + 2.42, y0 + .55, 16]);
    put('heladera', x0 + 3.15, y0 + .15, {}); put('expendedora', x0 + 3.9, y0 + .15, {}); arcadeCon(x0 + 4.75, y0 + .2, s);
    put('mesaAlta', x0 + .7, y0 + 1.9, {}); put('banqueta', x0 + .4, y0 + 1.7, {}); put('banqueta', x0 + 1.3, y0 + 2.4, {});
    put('mesaAlta', x0 + 2.4, y0 + 1.9, {}); put('banqueta', x0 + 2.1, y0 + 1.7, {}); put('banqueta', x0 + 3.0, y0 + 2.4, {});
    put('sillon2', x0 + .35, y0 + 3.2, { mira: '+x', color: '#5d7fb3' }); put('mesaRatona', x0 + 1.4, y0 + 3.6, {});
    parPing(x0 + 2.5, x0 + 4.65, y0 + 3.85, x0 + 2.8, y0 + 3.4, s); put('puff', x0 + 4.9, y0 + 3.6, { color: '#9c88c0' }); put('puff', x0 + 5.3, y0 + 4.3, { color: '#4fb176' });
    put('planta', x0 + .3, y0 + 5.2, { tipo: 'mediana' });
    spotsOcio.push({ x: x0 + .75, y: y0 + 3.6, mira: '+x', sit: true, sofa: true, sala: s }, { x: x0 + .75, y: y0 + 4.1, mira: '+x', sit: true, sofa: true, sala: s },
      { x: x0 + 1.15, y: y0 + 1.6, mira: '+y', sit: false, sala: s, act: 'cafe' }, { x: x0 + 2.9, y: y0 + 1.6, mira: '+y', sit: false, sala: s, act: 'cafe' },
      { x: x0 + 1.8, y: y0 + 1.15, mira: '-y', sit: false, sala: s, act: 'cafe' });
    cafeYo = { x: x0 + .85, y: y0 + .8, mira: '-y', sit: false, sala: s };   // vos, frente a la cafetera
    /* si la sala quedó más ancha (se estiró hasta el borde de su fila), suma rincones de 3.4 de ancho, alternando
       un living (sillón, mesa ratona, sillón chico y dos arcades contra la pared) y un bar (mesas altas, ping-pong
       y expendedora). Cada rincón trae sus lugares para descansar; la franja de abajo queda libre para caminar */
    var fin = s.r[2] - (s.norte ? 1.4 : .4);   // con la puerta arriba, la esquina de la puerta queda libre
    for (var k = 0, lx = x0 + 6.0; lx + 3.4 <= fin; k++, lx += 3.4) {
      if (k % 2 === 0) {
        arcadeCon(lx + .4, y0 + .2, s); arcadeCon(lx + 1.0, y0 + .2, s); put('planta', lx + 2.8, y0 + .35, { tipo: 'alta' });
        put('sillon2', lx + .3, y0 + 2.2, { mira: '+x', color: ['#7a9a6a', '#5d7fb3', '#a0644a'][(k / 2) % 3] }); put('mesaRatona', lx + 1.15, y0 + 2.6, {});
        put('sillon1', lx + 2.3, y0 + 2.5, { mira: '-x', color: '#c47a4a' }); put('puff', lx + 1.3, y0 + 3.6, { color: '#9c88c0' });
        spotsOcio.push({ x: lx + .7, y: y0 + 2.6, mira: '+x', sit: true, sofa: true, sala: s }, { x: lx + .7, y: y0 + 3.1, mira: '+x', sit: true, sofa: true, sala: s },
          { x: lx + 2.5, y: y0 + 2.8, mira: '-x', sit: true, sofa: true, sala: s });
      } else {
        put('expendedora', lx + .3, y0 + .15, {}); put('dispensador', lx + 1.3, y0 + .3, {});
        put('mesaAlta', lx + .3, y0 + 1.6, {}); put('banqueta', lx + .0, y0 + 1.4, {}); put('banqueta', lx + .9, y0 + 2.1, {});
        put('mesaAlta', lx + 2.0, y0 + 1.6, {}); put('banqueta', lx + 1.7, y0 + 1.4, {}); put('banqueta', lx + 2.6, y0 + 2.1, {});
        parPing(lx + .6, lx + 2.75, y0 + 3.75, lx + .9, y0 + 3.3, s);
        spotsOcio.push({ x: lx + .75, y: y0 + 1.3, mira: '+y', sit: false, sala: s, act: 'cafe' }, { x: lx + 2.45, y: y0 + 1.3, mira: '+y', sit: false, sala: s, act: 'cafe' });
      }
    }
    if (s.r[2] - x0 > 8.6) put('planta', s.r[2] - .7, s.norte ? y0 + 5.2 : y0 + .35, { tipo: 'mediana' });
  }
  /* ---------- ocio con algo para hacer ----------
     Cada lugar de descanso puede tener una actividad: «cafe» (de pie con la taza), «arcade» (jugando de espaldas, y la
     máquina se pone en juego solo mientras alguien juega) o «pingpong» (de a dos: con compañero del otro lado de la mesa
     pelotean, solo espera con la raqueta en la mano) */
  function jugandoEn(sp) { return Object.keys(figs).some(function (k) { var f = figs[k]; return f.spot === sp && f.modo === 'ocio' && !f.ruta; }); }
  function vaA(sp) { return Object.keys(figs).some(function (k) { var f = figs[k]; return f.spot === sp && f.modo === 'ocio'; }); }
  function arcadeCon(x, y, s) {
    var sp = { x: x + .25, y: y + .85, mira: '-y', sit: false, sala: s, act: 'arcade' };
    put('arcade', x, y, { mira: '+y', jugando: function () { return jugandoEn(sp); } });
    spotsOcio.push(sp);
  }
  function parPing(xa, xb, y, mx, my, s) {
    var a = { x: xa, y: y, mira: '+x', sit: false, sala: s, act: 'pingpong' }, b = { x: xb, y: y, mira: '-x', sit: false, sala: s, act: 'pingpong' };
    a.par = b; b.par = a; a.golpe = 0; b.golpe = 8; spotsOcio.push(a, b);   // cuadro (de 16) en que la pelotita llega a cada uno
    put('pingpong', mx, my, { enJuego: function () { return jugandoEn(a) && jugandoEn(b); } });   // con los dos jugando, las raquetas están en sus manos
    mesasPing.push({ a: a, b: b, x0: mx + .1, x1: mx + 1.4, y: my + .42 });
  }
  /* cuadro del golpe según cuánto falta para que llegue la pelotita (k = 0 es el contacto): atrás, arriba, adelante
     justo al pegarle y después vuelve y espera */
  function fraseRaqueta(k) { return k === 13 || k === 14 ? 0 : k === 15 ? 1 : k <= 1 ? 2 : 3; }
  /* la pelotita va y viene en arco sobre la mesa mientras juegan los dos; pica una vez en cada mitad. Entra en el orden
     de dibujo como una figura más (ordenar), así queda detrás de quien está más cerca y delante de quien está más lejos */
  function pelotas() {
    var out = [];
    mesasPing.forEach(function (m) {
      if (!jugandoEn(m.a) || !jugandoEn(m.b)) return;
      var fr = (T % 16) / 16, ida = fr < .5, u = ida ? fr * 2 : (fr - .5) * 2, x = ida ? m.x0 + (m.x1 - m.x0) * u : m.x1 - (m.x1 - m.x0) * u;
      /* sale de la raqueta (z 11), pica en la mitad del otro (z 7.8, la mesa) y sube hasta la otra raqueta */
      var z = u < .65 ? 11 + (7.8 - 11) * (u / .65) + Math.sin(u / .65 * Math.PI) * 5 : 7.8 + (11 - 7.8) * ((u - .65) / .35) + Math.sin((u - .65) / .35 * Math.PI) * 2;
      var y = m.y;
      out.push({ b: [x - .03, y - .03, x + .03, y + .03, z + 1], d: x + y, encima: true, f: function () {
        var sb = iso(x, y), pb = up(iso(x, y), z);
        N.alpha(.35, function () { N.rect(R(sb[0]) - 1, R(sb[1] - 7.6 * S), 2, 1, '#1f4d33'); });
        N.rect(R(pb[0]) - 1, R(pb[1]) - 1, 2, 2, '#ffffff'); N.px(R(pb[0]), R(pb[1]) - 1, '#fff6d0');
      } });
    });
    return out;
  }
  function salaRecepcion(s) {
    var x0 = s.r[0], y0 = s.r[1];
    put('mostrador', x0 + 1.0, y0 + 2.0, { mira: '+y' }); put('dispensador', x0 + 3.45, s.norte ? y0 + 5.2 : y0 + .3, {});   // con la puerta arriba, el dispensador baja put('planta', x0 + .3, y0 + .35, { tipo: 'alta' });
    put('sillon2', x0 + .3, y0 + 4.2, { mira: '+x', color: '#5d7fb3' }); put('planta', x0 + .35, y0 + 3.6, { tipo: 'chica' }); put('planta', x0 + 2.5, y0 + 5.0, { tipo: 'mediana' });
    var texto = textoCartel(oficinaNombre, 3.45 - .1 - .75);
    if (texto) atDecor(x0 + y0 + 1.5, function () { cartelNombre(x0 + .75, y0, 3.5, texto); }, [x0 + .75, y0, x0 + 3.3, y0 + .03, WHI]);
    recepcion = { x: x0 + 1.8, y: y0 + 2.9, sala: s };
    recepcionYo = { x: x0 + 2.6, y: y0 + 3.3, mira: '-x', sit: false, sala: s };   // vos, recibiendo al lado del mostrador
  }
  /* el despacho de quien atiende la secretaría, pegado al tuyo: escritorio con monitor (uno por persona, hasta dos),
     archiveros contra la pared y dos sillas para las visitas */
  function salaSecretaria(s) {
    var x0 = s.r[0], y0 = s.r[1], ag = (s.agentes || []).slice(0, 2), n = Math.max(ag.length, 1);
    for (var i = 0; i < n; i++) escritorioSecretaria(x0 + (n === 1 ? 1.4 : .7 + i * 1.6), y0 + 2.3, ag[i], s);
    put('archivero', x0 + .3, y0 + .2, { mira: '+y' }); put('archivero', x0 + .78, y0 + .2, { mira: '+y' });
    put('planta', s.r[2] - .9, y0 + .35, { tipo: 'alta' });
    put('sillaVisita', x0 + 1.5, y0 + 3.4, { mira: '-y' }); put('sillaVisita', x0 + 2.2, y0 + 3.4, { mira: '-y' });
    put('muebleBajo', x0 + .25, y0 + 4.3, { mira: '+x' });
  }
  function escritorioSecretaria(x, y, a, s) {
    put('escritorio', x, y, { mira: '+y', mat: 'blanco' });
    at(50, function () { M.monitor(x + .45, y + .32, { mira: '-y', estado: estadoMonitor(a && a.id), t: T, luz: LUZ, seed: x * 3 }); M.tecladoMouse(x + .5, y + .12, { mira: '-y' }); M.papeles(x + .1, y + .2, {}); }, [x, y, x + 1.1, y + .6, 16]);
    var p = { x: x + .55, y: y - .4 }; silla(p, '+y');
    if (a) puestos[a.id] = { x: p.x, y: p.y, mira: '+y', sala: s, aisle: { x: x + 1.4, y: p.y } };
  }
  /* bandeja de entregas sobre tu escritorio: hojas del color del departamento de quien la hizo */
  function dibujarBandeja() {
    if (!bandeja) return;
    var b = bandeja, z = 8, hojas = (muroDatos.entregas || []).slice(0, 8);
    box(b.x, b.y, .32, .24, z, .6, { t: '#4a4d55', l: '#3a3d45', r: '#2c2e35', o: N.OUT });
    hojas.forEach(function (e, i) { var c = e.origen === 'reunion' ? '#0a5fb4' : (deptoColor[deptoDe(e.agente)] || '#6b7078');
      box(b.x + .03, b.y + .03, .26, .18, z + .6 + i * .35, .3, { t: i === hojas.length - 1 ? '#ffffff' : '#f2efe8', l: c, r: shade(c, .8) }); });
  }
  function deptoDe(id) { var f = figs[id]; return f && f.a ? f.a.departamento : null; }

  /* ---------- piso, paredes exteriores y ventanales ---------- */
  var MADERA = ['#d3a571', '#c4945f', '#ad7f4f', '#946a40'], BALDOSA = ['#d6d0c6', '#c8c1b5'];
  function pisoMadera(x0, y0, x1, y1) {
    quad(x0, y0, x1, y1, MADERA[1]);
    for (var y = y0; y <= y1 + .001; y += 1 / 3) L(iso(x0, y), iso(x1, y), MADERA[2]);
    var r = rng(R(x0 * 31 + y0 * 7)), j = 0;
    for (y = y0; y < y1 - .01; y += 1 / 3, j++) { for (var x = x0 + (j % 3) * .7; x < x1; x += 2.1) L(iso(x, y), iso(x, Math.min(y + 1 / 3, y1)), MADERA[3]);
      for (var k = 0; k < (x1 - x0) * 1.5; k++) { var p = iso(x0 + r() * (x1 - x0), y + r() / 3); px(p[0], p[1], r() < .5 ? MADERA[0] : MADERA[2]); } }
  }
  function pisoBaldosa(x0, y0, x1, y1) {
    quad(x0, y0, x1, y1, BALDOSA[0]);
    for (var x = Math.ceil(x0 * 2) / 2; x < x1; x += .5) L(iso(x, y0), iso(x, y1), BALDOSA[1]);
    for (var y = Math.ceil(y0 * 2) / 2; y < y1; y += .5) L(iso(x0, y), iso(x1, y), BALDOSA[1]);
  }
  function ventanal(Pf, u0, u1, s) {
    var F = FASE || FASES[3], r = rng(s * 37), MC = '#535a68';
    poly([Pf(u0, 9), Pf(u1, 9), Pf(u1, 41), Pf(u0, 41)], MC); poly([Pf(u0 + .05, 10), Pf(u1 - .05, 10), Pf(u1 - .05, 40), Pf(u0 + .05, 40)], F.sky);
    var BC = { noche: ['#2c3866', '#38457a'], anochecer: ['#3a3466', '#463e72'], atardecer: ['#a06c78', '#b07e84'], amanecer: ['#b99bad', '#c6aab8'], tarde: ['#a9b2c2', '#98a3b6'] }[F.k] || ['#9db1ca', '#8aa0bd'];
    var lit = F.noche || F.k === 'anochecer' || F.k === 'atardecer', c, k;
    if (!lit) { for (k = 0; k < 2; k++) { c = Pf(u0 + .4 + r() * (u1 - u0 - .8), 33 + r() * 4); rect(c[0] - 4, c[1], 10, 1, '#ffffff'); rect(c[0] - 2, c[1] - 1, 5, 1, '#ffffff'); } }
    else if (F.noche) { for (k = 0; k < 8; k++) { c = Pf(u0 + .1 + r() * (u1 - u0 - .2), 30 + r() * 9); px(c[0], c[1], '#fff6c8'); }
      if (s === 1) { c = Pf(u0 + (u1 - u0) * .7, 36); disc(c[0], c[1], 4, '#fff3c8'); disc(c[0] + 2, c[1] - 1, 3, F.sky); } }   // luna, en la primera ventana
    for (var u = u0 + .05; u < u1 - .06;) {
      var w = .16 + r() * .3, h = 7 + r() * 18, ue = Math.min(u + w, u1 - .05), col = BC[(r() * 2) | 0];
      poly([Pf(u, 10), Pf(ue, 10), Pf(ue, 10 + h), Pf(u, 10 + h)], col);
      /* de noche hay más ventanas prendidas (y de 2 px, para que se vean) y el borde de arriba de cada edificio se aclara */
      for (var z = 13; z < 8 + h; z += 3) for (var q = u + .04; q < ue - .03; q += .08) if (r() < (lit ? (F.noche ? .55 : .35) : .18)) { c = Pf(q, z); px(c[0], c[1], lit ? '#ffd77a' : shade(col, 1.18)); if (F.noche) px(c[0] + 1, c[1], '#ffd77a'); }
      if (F.noche) L(Pf(u, 10 + h), Pf(ue, 10 + h), shade(col, 1.35));
      u = ue + .015;
    }
    var TC = { noche: '#22382c', anochecer: '#33424a', atardecer: '#5e6a48', amanecer: '#7a8a6a' }[F.k] || '#6f9e64';
    for (u = u0 + .12; u < u1 - .1; u += .15) { c = Pf(u, 11 + r() * 2); disc(c[0], c[1], 2 + ((r() * 2) | 0), TC); }
    for (u = u0 + 1.25; u < u1 - .3; u += 1.25) L(Pf(u, 9), Pf(u, 41), MC); L(Pf(u0, 29), Pf(u1, 29), MC); L(Pf(u0, 9), Pf(u1, 9), '#ece6db');
  }
  function dibujarPiso() {
    g.clearRect(0, 0, W, H);
    salas.forEach(function (s) { (s.tipo === 'recepcion' ? pisoBaldosa : pisoMadera).apply(null, s.r); });
    pisoBaldosa(0, 0, LAT, FY);
    pasillos.forEach(function (p) { pisoBaldosa(0, p[0], FX, p[1]); });
    salas.forEach(function (s) { var z = zonaAlfombra(s); if (!z || !M.alfombra) return; var r = s.r, m = .55, a = .55;   // mediana: la zona de trabajo con aire, sin ir de pared a pared
      M.alfombra(Math.max(r[0] + m, z[0] - a), Math.max(r[1] + m + .5, z[1] - a), Math.min(r[2] - m, z[2] + a), Math.min(r[3] - m, z[3] + a), { color: s.color }); });
    var b0 = iso(0, FY), b1 = iso(FX, FY), b2 = iso(FX, 0);
    poly([b0, b1, [b1[0], b1[1] + 6], [b0[0], b0[1] + 6]], '#8a6a4a'); poly([b2, b1, [b1[0], b1[1] + 6], [b2[0], b2[1] + 6]], '#6f5238');
    var WALL = '#ece3d3', WALL_L = '#ddd2bf', CAP = '#f7f1e6';
    poly([iso(0, 0), iso(FX, 0), up(iso(FX, 0), WH), up(iso(0, 0), WH)], WALL);
    poly([iso(0, 0), iso(0, FY), up(iso(0, FY), WH), up(iso(0, 0), WH)], WALL_L);
    poly([iso(0, 0), iso(FX, 0), up(iso(FX, 0), 4), up(iso(0, 0), 4)], '#8a7357'); poly([iso(0, 0), iso(0, FY), up(iso(0, FY), 4), up(iso(0, 0), 4)], '#6f5b44');
    var PB = function (u, z) { return up(iso(u, 0), z); }, PL = function (u, z) { return up(iso(0, u), z); }, sd = 1;
    salas.filter(function (s) { return s.fila === 0; }).forEach(function (s) { ventanal(PB, s.r[0] + .4, s.r[2] - .4, sd++); });
    /* la entrada de la oficina: puerta de vidrio en la pared de afuera, a la altura del hueco de la recepción, con felpudo */
    var recS = salas.filter(function (s) { return s.tipo === 'recepcion'; })[0], pu = recS ? entradaDe(recS) : null;
    for (var it = 0; it < tramosFila.length; it++) { var y = tramosFila[it][0] + .4, y1v = Math.min(tramosFila[it][1] - .8, FY - .4);
      if (pu && pu[0] > y && pu[1] < y1v) { ventanal(PL, y, pu[0] - .25, sd++); if (y1v - pu[1] > .8) ventanal(PL, pu[1] + .25, y1v, sd++); }
      else ventanal(PL, y, y1v, sd++); }
    salas.forEach(function (s) { var yu = s.norte ? s.r[1] - WT : s.r[3] - WT; quad(s.puerta.x - .45, yu, s.puerta.x + .45, yu + WT, '#9a7a56'); });   // umbral de cada puerta
    if (pu) { M.pared.puertaVidrio('y', pu[0], 0, 0, { w: pu[1] - pu[0] }); M.felpudo(.1, pu[0] + .2, { mira: '+x' }); quad(LAT - WT, pu[0], LAT, pu[1], '#a99f90'); }
    poly([up(iso(0, 0), WH - 2), up(iso(FX, 0), WH - 2), up(iso(FX, 0), WH), up(iso(0, 0), WH)], CAP); poly([up(iso(0, 0), WH - 2), up(iso(0, FY), WH - 2), up(iso(0, FY), WH), up(iso(0, 0), WH)], CAP);
    if (!FASE || !FASE.noche) N.alpha(.1, function () { salas.filter(function (s) { return s.fila === 0; }).forEach(function (s) { for (var u = s.r[0] + .4; u < s.r[2] - 1; u += 1.6) poly([PB(u + .1, 12), PB(u + 1.2, 12), iso(u + 2.4, 3.2), iso(u + .9, 3.2)], '#fff3d0'); }); });
  }
  /* dónde se trabaja o se sienta en cada sala; la alfombra se agranda un poco alrededor */
  function zonaAlfombra(s) {
    var x0 = s.r[0], y0 = s.r[1];
    if (!s.color || s.tipo === 'recepcion') return null;
    if (s.tipo === 'depto') { var n = Math.ceil(Math.max((s.agentes || []).length, 1) / 2); return [x0 + .45, y0 + 1.55, x0 + .9 + (n - 1) * 1.75 + 1.1 + .5, y0 + 4.05]; }
    if (s.tipo === 'direccion') return [x0 + .8, y0 + 1.5, x0 + 3.1, y0 + 4.1];
    if (s.tipo === 'secretaria') return [x0 + .6, y0 + 1.5, x0 + 3.3, y0 + 4.1];
    if (s.tipo === 'reunion') { var xr = x0 + Math.max(0, (s.r[2] - s.r[0] - 6.6) / 2); return [xr + .9, y0 + 1.45, xr + 5.5, y0 + 4.5]; }
    if (s.tipo === 'biblioteca') return [x0 + 1.0, y0 + 2.0, x0 + 3.0, y0 + 3.8];
    if (s.tipo === 'juegos') return [x0 + .2, y0 + 2.95, x0 + 2.3, y0 + 4.6];
    return null;
  }
  var pisos = {};
  function pisoPara(k) { if (pisos[k]) return pisos[k]; var cv = document.createElement('canvas'); cv.width = W; cv.height = H; dibujarPiso(); cv.getContext('2d').drawImage(mundo, 0, 0); pisos[k] = cv; return cv; }

  /* ---------- figuras: agentes y vos ---------- */
  /* al reconstruir (se agregan o sacan departamentos) las salas son objetos nuevos y pueden haberse corrido.
     salaIgual busca la sala nueva que ocupa el mismo lugar que una vieja; si no hay, la vieja ya no existe */
  function salaIgual(s) {
    if (!s) return null; if (salas.indexOf(s) >= 0) return s;
    for (var i = 0; i < salas.length; i++) { var n = salas[i]; if (n.tipo === s.tipo && n.r.every(function (v, j) { return Math.abs(v - s.r[j]) < 1e-3; })) return n; }
    return null;
  }
  function mismoLugar(p, q) { return Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3; }
  /* el lugar `sp` (de la oficina de antes) en la oficina de ahora, o null si su sala se movió o desapareció */
  function lugarNuevo(sp) {
    var ns = salaIgual(sp.sala); if (!ns) return null;
    for (var i = 0; i < spotsOcio.length; i++) if (spotsOcio[i].sala === ns && mismoLugar(spotsOcio[i], sp)) return spotsOcio[i];   // el ping-pong y el café se reconocen por identidad
    return Object.assign({}, sp, { sala: ns });
  }
  /* quien estaba caminando, descansando, en una reunión o de visita guarda la ruta y el lugar del plano viejo:
     si su puesto o el lugar adonde iba se movieron, vuelve a su puesto nuevo (revisar lo vuelve a mandar si hace falta) */
  function reubicar(f, home) {
    var sp = f.spot ? lugarNuevo(f.spot) : null;
    if (mismoLugar(f.home, home) && salaIgual(f.home.sala) && (!f.spot || sp)) { f.spot = sp; return; }
    f.ruta = null; f.k = 0; f.spot = null; f.modo = 'puesto'; f.hablar = false; f.ocioDesde = 0; f.destYo = 'puesto';
    f.x = home.x; f.y = home.y; f.mira = home.mira; f.sit = home.sit !== false;
  }
  function figura(a, home, esYo) {
    var f = figs[a.id] || { a: a, x: home.x, y: home.y, mira: home.mira, sit: true, modo: 'puesto', ruta: null, k: 0, ocioDesde: 0, destYo: 'puesto' };
    if (f.home) reubicar(f, home);
    f.a = a; f.home = home; f.yo = !!esYo; f.c = App.Pixel ? App.Pixel.spec(a.avatar, a.id) : null;
    if (f.modo === 'puesto' && !f.ruta) { f.x = home.x; f.y = home.y; f.mira = home.mira; f.sit = home.sit !== false; }
    f.bib = a.id === BIB_ID;
    figs[a.id] = f; return f;
  }
  function bloqueado(id) { return trabajo[id] || ocupados[id] || elegido === id || faroDe[id] || reunionActual.ids.indexOf(id) >= 0; }
  var ESTADO_POSE = { pensando: 'pensar' };
  function poseDe(f) {
    if (f.ruta) return 'caminar';
    if (f.modo === 'ocio' && f.spot && f.spot.act) { var ac = f.spot.act; if (ac === 'cafe') return 'taza'; if (ac === 'arcade') return 'arcade'; if (ac === 'pingpong') return jugandoEn(f.spot.par) ? 'raqueta' : 'quieto'; }
    if (!f.sit) return f.bib && bibDatos.corriendo ? 'tablet' : f.hablar ? 'hablar' : 'quieto';
    var id = f.a.id;
    if (faroDe[id] === 'error' && f.modo === 'puesto') return 'error';
    var t = trabajo[id]; if (t && f.modo === 'puesto') return ESTADO_POSE[t.estado] || 'tipear';
    if (f.modo === 'ocio' && f.spot && f.spot.sofa) return 'dormir';
    return 'quieto';
  }
  function orient(m) { return { '+x': ['se', false], '+y': ['se', true], '-y': ['ne', false], '-x': ['ne', true] }[m] || ['se', false]; }
  function dibujarFigura(f, t) {
    var p = iso(f.x, f.y); f.sx = R(p[0]); f.sy = R(p[1]);
    var st = poseDe(f), sit = f.sit && !f.ruta;
    if ((f.mira === '-y' || f.mira === '-x') && st === 'pensar') st = 'tipear';
    var o = orient(f.mira);
    if (!sit) { g.fillStyle = 'rgba(40,25,30,.42)'; for (var y = -1; y <= 1; y++) { var w = y === 0 ? 8 : 6; g.fillRect(f.sx - w, f.sy + y, w * 2, 1); } }
    var seat = f.spot && f.spot.sofa ? 3.5 * S : 4 * S, sh = st === 'error' && (t % 16) < 6 ? (t % 2 ? 1 : -1) : 0, ay = sit ? f.sy - R(seat) : f.sy;
    var tc = t + (f.semilla || 0);
    if (st === 'raqueta') tc = 2 * fraseRaqueta((T - f.spot.golpe + 16) % 16);   // el golpe va con la pelotita (pelotas)
    if (f.c) drawChar(g, f.sx + sh, ay, f.c, o[0], sit, o[1], tc, st);
    f.top = sit ? ay - (drawChar.ALTO_SENTADO || 26) : ay - (drawChar.ALTO || 43);
    if (elegido === f.a.id || hover && (hover.tipo === 'agente' && hover.id === f.a.id || f.bib && hover.id === 'bibliotecario')) {
      var c = elegido === f.a.id ? '#ffcf5a' : '#ffffff', sx = f.sx, sy0 = f.sy;
      L([sx - 15, sy0], [sx, sy0 - 7], c); L([sx, sy0 - 7], [sx + 15, sy0], c); L([sx + 15, sy0], [sx, sy0 + 7], c); L([sx, sy0 + 7], [sx - 15, sy0], c);
    }
  }

  /* ---------- caminatas ---------- */
  var VEL = 1.6;
  function salida(s) { return { x: s.puerta.x, yIn: s.norte ? s.r[1] + .7 : s.r[3] - .7, yOut: s.pasilloY }; }
  function ruta(desde, hacia) {
    // desde/hacia: {x, y, sala, aisle?}
    var pts = [], a = salida(desde.sala), b = salida(hacia.sala);
    if (desde.aisle) pts.push(desde.aisle);
    var ay = desde.aisle ? desde.aisle.y : desde.y;
    if (desde.sala === hacia.sala) { if (hacia.aisle) pts.push({ x: hacia.aisle.x, y: ay }, hacia.aisle); pts.push({ x: hacia.x, y: hacia.y }); return pts; }
    pts.push({ x: a.x, y: ay }, { x: a.x, y: a.yIn }, { x: a.x, y: a.yOut });
    if (Math.abs(a.yOut - b.yOut) > 1e-6) pts.push({ x: LAT / 2, y: a.yOut }, { x: LAT / 2, y: b.yOut });
    pts.push({ x: b.x, y: b.yOut }, { x: b.x, y: b.yIn });
    var hy = hacia.aisle ? hacia.aisle.y : hacia.y;
    pts.push({ x: hacia.aisle ? hacia.aisle.x : hacia.x, y: b.yIn }, { x: hacia.aisle ? hacia.aisle.x : hacia.x, y: hy });
    pts.push({ x: hacia.x, y: hacia.y });
    return pts;
  }
  function ubicacion(f) { return f.modo === 'puesto' ? f.home : f.spot; }
  function irA(f, destino, modo) {
    var origen = ubicacion(f) || f.home;
    if (!origen || !destino || !origen.sala || !destino.sala) return;
    f.ruta = reducido ? null : ruta(origen, destino); f.k = 0; f.sit = false; f.modo = modo; f.spot = destino;
    if (reducido) { f.x = destino.x; f.y = destino.y; f.mira = destino.mira; f.sit = destino.sit !== false; }
  }
  function avanzar(f, dt) {
    if (!f.ruta) return;
    var paso = VEL * dt;
    while (paso > 0 && f.k < f.ruta.length) {
      var q = f.ruta[f.k], dx = q.x - f.x, dy = q.y - f.y, dist = Math.hypot(dx, dy);
      if (dist < 1e-3) { f.k++; continue; }
      f.mira = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? '+x' : '-x') : (dy > 0 ? '+y' : '-y');
      var m = Math.min(paso, dist); f.x += dx / dist * m; f.y += dy / dist * m; paso -= m;
    }
    if (f.k >= f.ruta.length) { f.ruta = null; var d = f.spot || f.home; f.x = d.x; f.y = d.y; f.mira = d.mira; f.sit = d.sit !== false; }
    sucio = true;
  }
  /* quién va a la reunión, quién vuelve, quién se va a descansar */
  function revisar(now) {
    var ids = reunionActual.ids || [];
    Object.keys(figs).forEach(function (id) {
      var f = figs[id]; if (f.bib) return; if (f.yo) { revisarYo(f, now); return; }
      var i = ids.indexOf(id);
      if (i >= 0 && i < sillasReu.length) { if (f.modo !== 'reunion' || f.spot !== sillasReu[i]) irA(f, Object.assign({ sit: true }, sillasReu[i]), 'reunion'); f.hablar = reunionActual.quien === id; return; }
      f.hablar = false;
      if (f.modo === 'reunion') { irA(f, Object.assign({ sit: true }, f.home), 'puesto'); return; }
      if (f.modo === 'ocio' && bloqueado(id)) { irA(f, Object.assign({ sit: true }, f.home), 'puesto'); return; }
      /* quien atiende la secretaría no se va a pasear: se queda en su escritorio */
      var enMostrador = f.home && f.home.sala && f.home.sala.tipo === 'secretaria';
      if (f.modo === 'puesto' && !f.ruta && !bloqueado(id) && spotsOcio.length && !reducido && !enMostrador) {
        if (!f.ocioDesde) f.ocioDesde = now + 15000 + (hashStr(id) % 30000);
        else if (now > f.ocioDesde) { var libre = spotsOcio.filter(function (s) { return !Object.keys(figs).some(function (k) { return figs[k].spot === s && figs[k].modo === 'ocio'; }); });
          /* si alguien espera en el ping-pong, casi siempre va a jugar con él */
          var conPar = libre.filter(function (sp) { return sp.act === 'pingpong' && vaA(sp.par); });
          if (conPar.length && hashStr(id + now) % 4) irA(f, conPar[0], 'ocio');
          else if (libre.length) irA(f, libre[hashStr(id) % libre.length], 'ocio');
          f.ocioDesde = 0; }
      } else if (f.modo === 'puesto') f.ocioDesde = 0;
    });
  }
  /* vos: en el despacho, salvo que estés con un agente abierto (visita), armando con el Creador (recepción),
     sin nada que hacer ni revisar (te vas a descansar con los demás) o un rato sin tocar nada con la oficina a la
     vista (café). Las piezas y la bandeja siguen yendo al despacho */
  var VISITA_MS = 3000, CAFE_MS = 5 * 60000, elegidoDesde = 0, ultimaActividad = performance.now();
  var OCIO_YO_MS = 20000, ROTA_YO_MS = 150000, libreYoDesde = 0, ocioYo = null;
  function visitaDe(f) {
    var h = f.home; if (!h || !h.aisle) return null;
    var norte = h.mira === '+y', x = h.x + (norte ? .6 : -.6), y = h.y + (norte ? -.15 : .15);
    return { x: x, y: y, mira: norte ? '-x' : '+x', sit: false, sala: h.sala, aisle: { x: norte ? h.aisle.x : x, y: h.aisle.y } };
  }
  function creadorAbierto() { try { return !!(App.Creador && App.Creador.abierta && App.Creador.abierta()); } catch (e) { return false; } }
  /* algo esperándote: un agente con aviso (pregunta, permiso, error, respuesta), la bandeja, una reunión o la biblioteca */
  function pendienteYo() {
    if (muroDatos.sinRevisar || reunionEspera || (bibDatos.pendientes && !bibDatos.corriendo)) return true;
    return Object.keys(faroDe).some(function (k) { return !!faroDe[k]; });
  }
  /* adónde ir a descansar: a jugar con quien espera en el ping-pong, si no a un lugar libre cerca de los que ya están
     descansando y, si no hay nadie, a cualquiera (al café, al arcade...). Los sillones no: ahí se duerme */
  function elegirOcioYo(antes) {
    var otros = Object.keys(figs).map(function (k) { return figs[k]; }).filter(function (f) { return !f.yo && f.modo === 'ocio' && f.spot; });
    var libres = spotsOcio.filter(function (sp) { return !sp.sofa && sp !== antes && !otros.some(function (f) { return f.spot === sp; }); });
    if (!libres.length) return antes && spotsOcio.indexOf(antes) >= 0 ? antes : null;
    var conPar = libres.filter(function (sp) { return sp.act === 'pingpong' && otros.some(function (f) { return f.spot === sp.par; }); });
    if (conPar.length) return conPar[0];
    var cerca = otros.length ? libres.map(function (sp) {
      var d = Math.min.apply(null, otros.map(function (f) { return f.spot.sala === sp.sala ? Math.hypot(f.spot.x - sp.x, f.spot.y - sp.y) : 99; }));
      return { sp: sp, d: d };
    }).filter(function (o) { return o.d < 99; }).sort(function (p, q) { return p.d - q.d; }) : [];
    if (cerca.length) return cerca[Math.floor(Math.random() * Math.min(3, cerca.length))].sp;
    return libres[Math.floor(Math.random() * libres.length)];
  }
  function destinoYo(now) {
    if (recepcionYo && creadorAbierto()) { libreYoDesde = 0; return { clave: 'recepcion', modo: 'recepcion', spot: recepcionYo }; }
    var a = elegido && figs[elegido];
    if (a && !a.yo && a.modo !== 'reunion' && now - elegidoDesde >= VISITA_MS) { var v = visitaDe(a); if (v) { libreYoDesde = 0; return { clave: 'visita:' + elegido, modo: 'visita', spot: v }; } }
    if (elegido || reducido || !spotsOcio.length || pendienteYo()) { libreYoDesde = 0; ocioYo = null; }
    else {
      if (!libreYoDesde) libreYoDesde = now;
      if (now - libreYoDesde >= OCIO_YO_MS) {
        var sigue = ocioYo && spotsOcio.indexOf(ocioYo.spot) >= 0 && now - ocioYo.desde < ROTA_YO_MS;
        if (!sigue) { var sp = elegirOcioYo(ocioYo && ocioYo.spot); ocioYo = sp ? { spot: sp, desde: now } : null; }
        if (ocioYo) return { clave: 'ocio:' + spotsOcio.indexOf(ocioYo.spot), modo: 'ocio', spot: ocioYo.spot };
      }
    }
    if (cafeYo && now - ultimaActividad >= CAFE_MS) return { clave: 'cafe', modo: 'cafe', spot: cafeYo };
    return null;
  }
  function revisarYo(f, now) {
    if (f.ruta) return;   // termina de llegar y recién ahí cambia de rumbo (si no, cruza paredes en diagonal)
    var d = destinoYo(now), clave = d ? d.clave : 'puesto';
    if (clave === f.destYo) return;
    f.destYo = clave; f.hablar = !!d && d.modo === 'visita';
    if (d) irA(f, d.spot, d.modo); else irA(f, Object.assign({ sit: true }, f.home), 'puesto');
  }
  function hashStr(s) { var h = 0; s = String(s); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

  /* ---------- pieza viajera de los flujos ---------- */
  function lugarDe(id) { if (!id) return recepcion ? { x: recepcion.x, y: recepcion.y, sala: recepcion.sala } : null; var f = figs[id]; var u = f && (f.yo ? f.home : (ubicacion(f) || f.home)); return u ? { x: u.x, y: u.y, sala: u.sala, aisle: u.aisle } : null; }
  function pieza(desde, hacia, color) {
    try {
      if (desde === hacia) return false;
      var a = lugarDe(desde), b = lugarDe(hacia); if (!a || !b) return false;
      var pts = [{ x: a.x, y: a.y }].concat(ruta(a, b));
      var largo = 0; for (var i = 1; i < pts.length; i++) largo += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      piezas.push({ pts: pts, largo: largo, t0: performance.now(), dur: Math.max(1500, Math.min(3000, largo * 260)), color: color || (deptoColor[deptoDe(hacia)] || '#f2b84b') });
      pedir(); return true;
    } catch (e) { return false; }
  }
  function dibujarPiezas(now) {
    piezas = piezas.filter(function (p) { return now - p.t0 < p.dur + 400; });
    piezas.forEach(function (p) {
      var u = Math.min(1, (now - p.t0) / p.dur), d = u * p.largo, i = 1, x = p.pts[0].x, y = p.pts[0].y;
      for (; i < p.pts.length; i++) { var a = p.pts[i - 1], b = p.pts[i], l = Math.hypot(b.x - a.x, b.y - a.y); if (d <= l) { x = a.x + (b.x - a.x) * d / (l || 1); y = a.y + (b.y - a.y) * d / (l || 1); break; } d -= l; x = b.x; y = b.y; }
      var al = now - p.t0 > p.dur ? 1 - (now - p.t0 - p.dur) / 400 : 1, z = 14 + Math.sin(now / 120) * 1.5;
      N.alpha(.3 * al, function () { var s = iso(x, y); g.fillStyle = '#000'; g.fillRect(R(s[0]) - 4, R(s[1]) - 1, 8, 2); });
      N.alpha(al, function () { box(x - .12, y - .12, .24, .24, z, 2.4, N.tonos(p.color, N.OUT)); });
    });
    if (piezas.length) sucio = true;
  }

  /* ---------- orden de dibujo isométrico ---------- */
  function caja(it) { var b = it.b, l = iso(b[0], b[3])[0], r = iso(b[2], b[1])[0], tp = iso(b[0], b[1])[1] - b[4] * S - 6, bt = iso(b[2], b[3])[1] + 2; return [l, tp, r, bt]; }
  function solapa(p, q) { return p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3]; }
  function atras(A, B) { return A[2] <= B[0] + 1e-6 || A[3] <= B[1] + 1e-6; }
  function antes(A, B) { var ab = atras(A.b, B.b), ba = atras(B.b, A.b); if (ab && !ba) return true; if (ba && !ab) return false;
    if (!ab && !ba && !!A.enSofa !== !!B.enSofa) return !!B.enSofa;   // quien está sentado en un sillón queda dentro de su caja: se dibuja encima de él
    if (!ab && !ba && !!A.encima !== !!B.encima) return !!B.encima;   // la pelotita, sobre la mesa de ping-pong
    return A.d < B.d; }
  function prepararEstaticos() {
    var Ls = items.filter(function (i) { return i.b; });
    Ls.forEach(function (i) { i.sb = caja(i); i.sal = []; i.ent0 = 0; });
    for (var i = 0; i < Ls.length; i++) for (var j = i + 1; j < Ls.length; j++) { var A = Ls[i], B = Ls[j]; if (!solapa(A.sb, B.sb)) continue; if (antes(A, B)) { A.sal.push(j); B.ent0++; } else { B.sal.push(i); A.ent0++; } }
    EST = { L: Ls, sinCaja: items.filter(function (i) { return !i.b; }).sort(function (p, q) { return p.d - q.d; }) };
  }
  function ordenar() {
    if (!EST) prepararEstaticos();
    var Ls = EST.L, n0 = Ls.length;
    var ags = Object.keys(figs).map(function (id) { var f = figs[id]; return { b: [f.x - .07, f.y - .07, f.x + .07, f.y + .07, 18], d: f.x + f.y, enSofa: !!(f.sit && !f.ruta && f.spot && f.spot.sofa), f: function (t) { dibujarFigura(f, t); } }; }).concat(pelotas());
    var todos = Ls.concat(ags), n = todos.length, ent = new Int32Array(n), extra = [];
    for (var i = 0; i < n; i++) { extra.push([]); if (i < n0) ent[i] = Ls[i].ent0; }
    ags.forEach(function (A, ai) { var ia = n0 + ai; A.sb = caja(A);
      for (var j = 0; j < n; j++) { if (j === ia) continue; var B = todos[j]; if (j > ia || j < n0) { if (!solapa(A.sb, B.sb || caja(B))) continue; if (antes(A, B)) { extra[ia].push(j); ent[j]++; } else { extra[j].push(ia); ent[ia]++; } } } });
    var heap = [], hecho = new Uint8Array(n), out = [];
    function push(i) { heap.push(i); var c = heap.length - 1; while (c > 0) { var p = (c - 1) >> 1; if (todos[heap[p]].d <= todos[heap[c]].d) break; var t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; } }
    function pop() { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var c = 0; for (;;) { var l = 2 * c + 1, r = l + 1, m = c; if (l < heap.length && todos[heap[l]].d < todos[heap[m]].d) m = l; if (r < heap.length && todos[heap[r]].d < todos[heap[m]].d) m = r; if (m === c) break; var t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m; } } return top; }
    for (i = 0; i < n; i++) if (!ent[i]) push(i);
    while (out.length < n) {
      var k; if (heap.length) k = pop(); else { var mm = -1; for (var q = 0; q < n; q++) if (!hecho[q] && (mm < 0 || todos[q].d < todos[mm].d)) mm = q; k = mm; }
      if (hecho[k]) continue; hecho[k] = 1; out.push(todos[k]);
      var sal = k < n0 ? Ls[k].sal.concat(extra[k]) : extra[k];
      for (var s = 0; s < sal.length; s++) { var jj = sal[s]; if (!hecho[jj] && --ent[jj] === 0) push(jj); }
    }
    return out.concat(EST.sinCaja);
  }

  /* ---------- render ---------- */
  function render(now) {
    FASE = fase(); LUZ = FASE.glow;
    N.g = g; g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, W, H);
    g.drawImage(pisoPara(FASE.k), 0, 0);
    ordenar().forEach(dibujarItem);
    dibujarPiezas(now);
    var F = FASE;
    if (F.tint) { g.globalCompositeOperation = 'multiply'; if (F.glow > 0) g.drawImage(luzPara(F), 0, 0); else { g.fillStyle = F.tint; g.fillRect(0, 0, W, H); } g.globalCompositeOperation = 'destination-in'; g.drawImage(pisoPara(F.k), 0, 0); g.globalCompositeOperation = 'source-over'; }
    dibujarGlobos();   // después de la luz: de noche se siguen leyendo
  }
  /* ---------- globitos sobre las cabezas (y sobre la bandeja y la sala de reuniones) ----------
     Blanco = está haciendo algo (y si es con un conector que tiene el suyo: la agenda, un mensaje, la plata, el teléfono, algo al celu); de color y rebotando = algo para vos (amarillo te necesita, rojo error, verde terminó).
     El ícono se dibuja a 1 px del mundo (18×14) para que tenga detalle. En la vista general reemplazan a las tarjetas. */
  var G2 = { k: '#2a1f2e', w: '#ffffff', r: '#e2574c', R: '#a83a32', b: '#4a80c6', B: '#2f5a94', l: '#cfe0f5', y: '#f6c64f', Y: '#c98a1f', g: '#4fb176', G: '#2e7d50',
    p: '#f39ab0', s: '#9aa1ad', S: '#d9dde4', m: '#a0644a', M: '#e8c9a0', o: '#f08a3c' };
  var GLOBOS2 = { pensando: '#ffffff', escribiendo: '#ffffff', leyendo: '#ffffff', buscando: '#ffffff', consultando: '#ffffff', hablando: '#ffffff', dormir: '#e9eef7',
    cafe: '#ffffff', libros: '#ffffff', aviso: '#f6c64f', permiso: '#f6c64f', error: '#e2574c', listo: '#4fb176', bandeja: '#f6c64f', reunion: '#f6c64f', novedades: '#ffffff',
    agenda: '#ffffff', mensaje: '#ffffff', telefono: '#ffffff', plata: '#ffffff', temporizador: '#ffffff', alcelu: '#ffffff' };
  var SALTA2 = { aviso: 1, permiso: 1, error: 1, bandeja: 1, reunion: 1 };
  function icono2(tipo, X, Y, t) {
    var C = G2, p = function (x, y, c) { g.fillStyle = c; g.fillRect(X + x, Y + y, 1, 1); }, r = function (x, y, w, h, c) { g.fillStyle = c; g.fillRect(X + x, Y + y, w, h); };
    var ln = function (x0, y0, x1, y1, c, s) { s = s || 1; var n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1; for (var i = 0; i <= n; i++) r(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), s, s, c); };
    var aro = function (cx, cy, rad, c, relleno) { for (var y = -rad; y <= rad; y++) for (var x = -rad; x <= rad; x++) { var d = x * x + y * y; if (d <= rad * rad + rad) { if (relleno && d <= (rad - 1) * (rad - 1) + rad - 1) p(cx + x, cy + y, relleno); else if (d > (rad - 1) * (rad - 1) + rad - 1) p(cx + x, cy + y, c); } } };
    var txt = function (filas, x, y, pal) { filas.forEach(function (f, j) { for (var i = 0; i < f.length; i++) if (pal[f[i]]) p(x + i, y + j, pal[f[i]]); }); };
    switch (tipo) {
      case 'pensando': for (var i = 0; i < 3; i++) { var on = i <= (t >> 1) % 3; r(2 + i * 5, 5, 4, 4, on ? C.k : C.S); } break;
      case 'escribiendo':   // lápiz en diagonal y la línea que va dejando
        ln(2, 9, 11, 0, C.k, 4); ln(3, 10, 12, 1, C.y, 2); ln(4, 9, 12, 1, C.Y, 1); ln(11, 1, 13, -1, C.k, 1);
        r(11, 1, 2, 2, C.p); r(12, 0, 1, 1, C.p); r(10, 3, 2, 1, C.s); r(3, 10, 2, 2, C.M); p(2, 12, C.k); p(3, 12, C.k);
        for (var q = 0; q < Math.min(10, 4 + (t % 8)); q++) p(6 + q, 12 + ((q >> 1) % 2), C.b); break;
      case 'leyendo':       // libro abierto con renglones
        r(1, 2, 16, 10, C.B); r(2, 2, 7, 9, C.w); r(9, 2, 7, 9, C.w); r(8, 2, 2, 10, C.k); r(2, 11, 14, 1, C.k);
        for (var j = 0; j < 4; j++) { r(3, 4 + j * 2, 4 + (j % 2), 1, C.s); r(11, 4 + j * 2, 4 - (j % 2), 1, C.s); } break;
      case 'buscando':      // lupa
        aro(7, 6, 5, C.k, C.l); p(5, 4, C.w); p(6, 4, C.w); p(5, 5, C.w); ln(11, 10, 15, 13, C.m, 2); ln(10, 9, 11, 10, C.k, 2); break;
      case 'consultando':   // dos personas y la pregunta entre ellas
        aro(4, 5, 2, C.B, C.b); r(1, 9, 7, 4, C.b); r(1, 9, 7, 1, C.B); aro(13, 5, 2, C.G, C.g); r(10, 9, 7, 4, C.g); r(10, 9, 7, 1, C.G);
        txt(['kk', '  k', ' k', '', ' k'], 8, 0, { k: C.k }); break;
      case 'hablando':      // parlante con ondas
        r(2, 5, 3, 4, C.k); for (var a = 0; a < 4; a++) r(5 + a, 5 - a, 1, 4 + 2 * a, C.k);
        var on2 = (t >> 1) % 2; r(11, 5, 1, 4, C.b); p(10, 4, C.b); p(10, 9, C.b);
        if (on2) { r(14, 3, 1, 8, C.b); p(13, 2, C.b); p(13, 11, C.b); } break;
      case 'dormir': txt(['kkkkkk', '    k ', '   k  ', '  k   ', ' k    ', 'kkkkkk'], 2, 6, { k: C.B }); txt(['kkkk', '  k ', ' k  ', 'kkkk'], 10, 2, { k: C.B }); txt(['kk', 'kk'], 15, 0, { k: C.B }); break;
      case 'cafe':          // taza con vapor
        r(3, 6, 9, 7, C.k); r(4, 6, 7, 6, C.w); r(4, 6, 7, 2, C.m); r(12, 7, 3, 4, C.k); r(12, 8, 2, 2, C.w); r(2, 13, 13, 1, C.s);
        var v = (t >> 1) % 2; ln(5, 4 - v, 6, 1 - v, C.s); ln(9, 4 - (1 - v), 10, 1 - (1 - v), C.s); break;
      case 'libros':        // estante con lomos de colores
        [[1, C.r, 10], [4, C.b, 12], [7, C.g, 9], [10, C.y, 11]].forEach(function (b) { r(b[0], 13 - b[2], 3, b[2], C.k); r(b[0], 14 - b[2], 2, b[2] - 1, b[1]); r(b[0], 10, 2, 1, C.w); });
        ln(13, 13, 16, 4, C.k, 2); ln(14, 12, 16, 6, C.o, 1); r(0, 13, 18, 1, C.m); break;
      case 'aviso':         // signo de pregunta
        txt([' kkkkk ', 'kkkkkkk', 'kk   kk', '     kk', '    kkk', '   kkk ', '   kk  ', '   kk  ', '       ', '   kk  ', '   kk  '], 5, 1, { k: C.k }); break;   // x=5: el palito y el punto quedan en el centro del globo y sobre la punta
      case 'permiso':       // candado
        aro(9, 6, 4, C.k); aro(9, 6, 3, C.k); r(7, 5, 5, 2, GLOBOS2.permiso); r(3, 6, 12, 8, C.k); r(4, 7, 10, 6, C.Y); r(4, 7, 10, 1, C.y); r(8, 9, 2, 3, C.k); break;
      case 'error':         // signo de admiración
        r(7, 1, 4, 8, C.w); r(8, 9, 2, 1, C.w); r(7, 11, 4, 2, C.w); break;
      case 'listo':         // tilde grueso
        ln(2, 7, 6, 11, C.w, 3); ln(6, 11, 14, 2, C.w, 3); break;
      case 'novedades':     // corcho con papelitos y chinches
        r(1, 1, 16, 12, C.k); r(2, 2, 14, 10, C.M); r(3, 3, 5, 4, C.y); r(10, 3, 5, 3, C.p); r(4, 8, 5, 3, C.l); r(11, 7, 4, 4, C.w);
        p(5, 3, C.r); p(12, 3, C.b); p(6, 8, C.r); p(13, 7, C.b); break;
      case 'bandeja':       // bandeja con papeles
        r(4, 1, 10, 7, C.w); r(4, 1, 10, 1, C.s); r(6, 3, 6, 1, C.s); r(6, 5, 5, 1, C.s); r(1, 8, 16, 6, C.k); r(2, 9, 14, 4, C.m); r(6, 9, 6, 2, C.k); r(7, 9, 4, 1, C.M); break;
      case 'agenda':        // hoja de calendario con los aros y el día marcado
        r(2, 2, 14, 12, C.k); r(3, 3, 12, 3, C.r); r(3, 6, 12, 7, C.w); r(5, 0, 2, 4, C.k); r(11, 0, 2, 4, C.k); p(5, 1, C.s); p(11, 1, C.s);
        for (var fy = 0; fy < 3; fy++) for (var fx = 0; fx < 5; fx++) r(4 + fx * 2, 7 + fy * 2, 1, 1, C.s);
        if ((t >> 2) % 2) { r(9, 8, 3, 3, C.b); p(10, 9, C.w); } else r(10, 9, 1, 1, C.b); break;
      case 'mensaje':       // sobre cerrado, y el puntito de nuevo
        r(1, 3, 16, 10, C.k); r(2, 4, 14, 8, C.w); ln(2, 4, 8, 9, C.k, 1); ln(15, 4, 9, 9, C.k, 1); r(8, 9, 2, 1, C.k);
        if ((t >> 2) % 2) { r(14, 0, 4, 4, C.k); r(15, 1, 2, 2, C.g); } break;
      case 'telefono':      // el tubo del teléfono y el ring
        txt(['GGGG          ', 'GgggG         ', 'GggggG        ', 'GgggG         ', 'GggG          ', 'GggG          ', 'GgggG         ', ' GgggG     GG ', '  GgggG   GggG', '   GggggGGgggG', '    GgggggggG ', '     GGGGGGG  '], 2, 1, { G: C.G, g: C.g });
        if ((t >> 1) % 2) { ln(9, 4, 11, 2, C.k, 1); ln(11, 6, 15, 2, C.k, 1); ln(14, 7, 16, 5, C.k, 1); } else { p(10, 3, C.k); p(13, 4, C.k); } break;
      case 'plata':         // billete con el signo y una moneda que cae
        r(1, 5, 16, 9, C.G); r(2, 6, 14, 7, C.g); txt([' k ', 'kkk', 'k  ', 'kkk', '  k', 'kkk', ' k '], 8, 6, { k: C.G }); p(3, 7, C.G); p(14, 11, C.G); p(3, 11, C.G); p(14, 7, C.G);
        var cy = (t >> 1) % 2; aro(14, 2 + cy, 2, C.Y, C.y); p(14, 2 + cy, C.Y); break;
      case 'temporizador':  // cronómetro con la aguja que da la vuelta
        r(8, 0, 2, 1, C.k); r(7, 1, 4, 1, C.k); aro(9, 8, 6, C.k, C.w); p(15, 3, C.k); p(14, 2, C.k);
        var A = [[0, -4], [3, -3], [4, 0], [3, 3], [0, 4], [-3, 3], [-4, 0], [-3, -3]][t % 8];
        ln(9, 8, 9 + A[0], 8 + A[1], C.r, 1); p(9, 8, C.k); break;
      case 'alcelu':        // flecha que entra al celular
        r(10, 0, 7, 14, C.k); r(11, 1, 5, 10, C.l); r(13, 12, 1, 1, C.s);
        var dx = t % 4 < 3 ? t % 4 : 2; ln(1 + dx, 6, 6 + dx, 6, C.b, 2); ln(5 + dx, 3, 8 + dx, 6, C.b, 1); ln(5 + dx, 9, 8 + dx, 6, C.b, 1);
        if (t % 4 === 3) { r(12, 3, 3, 1, C.b); r(12, 5, 3, 1, C.b); r(12, 7, 2, 1, C.b); } break;
      case 'reunion':       // campana
        r(8, 0, 2, 2, C.k); r(6, 2, 6, 1, C.k); r(5, 3, 8, 6, C.k); r(6, 3, 5, 6, C.Y); r(7, 3, 2, 5, C.y); r(3, 9, 12, 2, C.k); r(4, 9, 10, 1, C.Y); r(8, 11, 2, 2, C.k);
        if ((t >> 2) % 2) { ln(1, 3, 2, 1, C.k); ln(16, 3, 15, 1, C.k); } break;
    }
  }
  function globo(cx, by, tipo, t, num) {
    var fondo = GLOBOS2[tipo]; if (!fondo) return;
    var w = 24, h = 18, x0 = R(cx - w / 2), y0 = R(by - h - 5) - (SALTA2[tipo] && (t >> 2) % 2 ? 2 : 0), O = '#2a1f2e';
    var rr = function (x, y, ww, hh, c) { g.fillStyle = c; g.fillRect(x, y, ww, hh); };
    N.alpha(.25, function () { rr(x0 + 2, y0 + 2, w, h, '#000'); });
    rr(x0 + 2, y0 - 1, w - 4, h + 2, O); rr(x0 - 1, y0 + 2, w + 2, h - 4, O); rr(x0, y0, w, h, O);
    rr(x0 + 2, y0, w - 4, h, fondo); rr(x0, y0 + 2, w, h - 4, fondo); rr(x0 + 1, y0 + 1, w - 2, h - 2, fondo);
    var tx = x0 + R(w / 2) - 3; rr(tx, y0 + h, 6, 1, fondo); rr(tx + 1, y0 + h + 1, 4, 1, fondo); rr(tx + 2, y0 + h + 2, 2, 1, fondo);
    rr(tx - 1, y0 + h, 1, 1, O); rr(tx + 6, y0 + h, 1, 1, O); rr(tx, y0 + h + 1, 1, 1, O); rr(tx + 5, y0 + h + 1, 1, 1, O); rr(tx + 1, y0 + h + 2, 1, 1, O); rr(tx + 4, y0 + h + 2, 1, 1, O); rr(tx + 2, y0 + h + 3, 2, 1, O);
    icono2(tipo, x0 + 3, y0 + 2, t);
    if (num) { var nx = x0 + w - 4, ny = y0 - 5; rr(nx - 1, ny - 1, 9, 9, O); rr(nx, ny, 7, 7, '#e2574c'); digito(nx + 2, ny + 1, Math.min(9, num)); }
  }
  var DIG = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
  function digito(x, y, d) { var s = DIG[d]; g.fillStyle = '#ffffff'; for (var i = 0; i < 15; i++) if (s[i] === '1') g.fillRect(x + i % 3, y + Math.floor(i / 3), 1, 1); }
  var GLO_EST = { pensando: 'pensando', escribiendo: 'escribiendo', trabajando: 'escribiendo', armando: 'escribiendo', leyendo: 'leyendo', buscando: 'buscando', consultando: 'consultando' };
  function globoDe(f) {
    var id = f.a.id;
    if (f.bib) return bibDatos.pendientes && !bibDatos.corriendo ? 'aviso' : bibDatos.corriendo ? 'libros' : null;
    if (f.yo) return null;
    var fa = faroDe[id];
    if (fa === 'error' || fa === 'permiso') return fa;
    if (fa === 'respuesta') return 'listo';
    if (fa && fa !== 'reunion') return 'aviso';
    if (reunionActual.quien === id) return 'hablando';
    var t = trabajo[id]; if (t && f.modo === 'puesto') return (GLOBOS2[t.globo] && t.globo) || GLO_EST[t.estado] || 'escribiendo';   // globo: el de la herramienta (la agenda, un mensaje…; ActividadRegistro.globo)
    if (f.modo === 'ocio' && !f.ruta) return f.spot && f.spot.sofa ? 'dormir' : f.spot && f.spot.act === 'cafe' ? 'cafe' : null;
    return null;
  }
  function dibujarGlobos() {
    Object.keys(figs).forEach(function (id) { var f = figs[id], tp = globoDe(f); if (tp && f.sx != null) globo(f.sx, f.top - 2, tp, T); });
    if (bandeja && muroDatos.sinRevisar) { var p = up(iso(bandeja.x + .15, bandeja.y + .1), 10); globo(p[0] + 16, p[1], 'bandeja', T, muroDatos.sinRevisar); }
    if (corcho && novDatos.sinVer) { var pc = up(iso(LAT, corcho.u + corcho.w / 2), corcho.z + corcho.h + 1); globo(pc[0], pc[1], 'novedades', T, novDatos.sinVer); }
    var sr = salas.filter(function (s) { return s.tipo === 'reunion'; })[0];
    if (sr && reunionEspera) { var q = up(iso((sr.r[0] + sr.r[2]) / 2, (sr.r[1] + sr.r[3]) / 2), 24); globo(q[0], q[1], 'reunion', T); }
  }
  /* ---------- sprites de los muebles fijos ----------
     Cada mueble se pinta con miles de fillRect de 1 px. Los que no se animan se graban una vez por fase del día
     (la luz cambia con la fase) en un canvas chico y después solo se copian; los animados se dibujan como siempre. */
  function grabador() {
    var ops = [], b = [Infinity, Infinity, -Infinity, -Infinity];
    return { fillStyle: '#000', globalAlpha: 1, ops: ops, b: b,
      fillRect: function (x, y, w, h) { ops.push(x, y, w, h, this.fillStyle, this.globalAlpha);
        b[0] = Math.min(b[0], x, x + w); b[1] = Math.min(b[1], y, y + h); b[2] = Math.max(b[2], x, x + w); b[3] = Math.max(b[3], y, y + h); } };
  }
  function volcar(rec, ctx, ox, oy) {
    var o = rec.ops;
    for (var i = 0; i < o.length; i += 6) { ctx.fillStyle = o[i + 4]; ctx.globalAlpha = o[i + 5]; ctx.fillRect(o[i] - ox, o[i + 1] - oy, o[i + 2], o[i + 3]); }
    ctx.globalAlpha = 1;
  }
  function dibujarItem(it) {
    if (it.vivo) { it.f(T); return; }
    var s = it.spr;
    if (s && s.k === FASE.k) { if (s.cv) g.drawImage(s.cv, s.x, s.y); return; }
    var rec = grabador(), g0 = N.g; leyoT = false; N.g = rec;
    try { it.f(T); } catch (e) { N.g = g0; it.vivo = true; it.f(T); return; }
    N.g = g0;
    if (it.det && leyoT) { it.vivo = true; volcar(rec, g, 0, 0); return; }
    var b = rec.b, x0 = Math.floor(b[0]), y0 = Math.floor(b[1]), cv = null;
    if (rec.ops.length) { cv = document.createElement('canvas'); cv.width = Math.max(1, Math.ceil(b[2]) - x0); cv.height = Math.max(1, Math.ceil(b[3]) - y0); volcar(rec, cv.getContext('2d'), x0, y0); g.drawImage(cv, x0, y0); }
    it.spr = { k: FASE.k, cv: cv, x: x0, y: y0 };
  }
  /* ---------- luces prendidas de noche ----------
     El tinte de la hora se multiplica sobre todo; de noche ese tinte es un mapa de luz: cada sala tiene sus luces de
     techo (una cada ~5 baldosas) y las lámparas suman su charco. Dentro de un charco el tinte se aclara hacia una luz
     cálida con una caída suave (sin tramar: escalado en pantalla, el tramado se veía como ruido). La luz no atraviesa
     paredes: cada charco solo pinta los píxeles donde se ve su zona (ver zonas()); las ventanas quedan en penumbra.
     Se arma una vez por fase y después solo se copia. */
  function hex(c) { var n = parseInt(c.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; }
  function cascara(pts) {   // envolvente convexa (monotone chain), en sentido horario en pantalla
    pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], hi = [], i;
    for (i = 0; i < pts.length; i++) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], pts[i]) <= 0) lo.pop(); lo.push(pts[i]); }
    for (i = pts.length - 1; i >= 0; i--) { while (hi.length > 1 && cr(hi[hi.length - 2], hi[hi.length - 1], pts[i]) <= 0) hi.pop(); hi.push(pts[i]); }
    return lo.slice(0, -1).concat(hi.slice(0, -1));
  }
  /* qué zona (sala o pasillo) se ve en cada píxel: se pintan los pisos y después la caja de cada mueble y pared en el
     orden de dibujo, cada una con el número de la zona hacia donde mira su cara visible. Así la luz respeta las paredes. */
  function zonas() {
    var lista = [];
    salas.forEach(function (s, i) { lista.push({ r: s.r, id: i + 1 }); });
    pasillos.forEach(function (p, i) { lista.push({ r: [LAT, p[0], FX, p[1]], id: salas.length + 1 + i, pasillo: true }); });
    lista.push({ r: [0, 0, LAT, FY], id: salas.length + 1 + pasillos.length, pasillo: true, lateral: true });
    function zonaEn(x, y) { for (var i = 0; i < lista.length; i++) { var r = lista[i].r; if (x >= r[0] && x < r[2] && y >= r[1] && y < r[3]) return lista[i].id; } return 0; }
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H; var ctx = cv.getContext('2d'), g0 = N.g; N.g = ctx;
    var col = function (id) { return 'rgb(' + id + ',0,0)'; };
    lista.forEach(function (z) { N.quad(z.r[0], z.r[1], z.r[2], z.r[3], col(z.id)); });
    ordenar().forEach(function (it) {
      var b = it.b; if (!b || b.length < 5 || it.enSofa !== undefined) return;
      var x = b[2] - b[0] < .3 ? b[2] + .05 : (b[0] + b[2]) / 2, y = b[3] - b[1] < .3 ? b[3] + .05 : (b[1] + b[3]) / 2, pts = [];
      [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].forEach(function (c) { var q = iso(c[0], c[1]); pts.push(q, up(q, b[4])); });
      N.poly(cascara(pts), col(zonaEn(x, y)));
    });
    N.g = g0;
    var d = ctx.getImageData(0, 0, W, H).data, Z = new Uint8Array(W * H);
    for (var o = 0; o < Z.length; o++) Z[o] = d[o * 4 + 3] > 200 ? d[o * 4] : 0;
    return { Z: Z, lista: lista };
  }
  function luzPara(F) {
    var conMonitor = Object.keys(trabajo).filter(function (id) { return puestos[id]; }).sort();
    var key = 'luz:' + F.k + ':' + conMonitor.join(','); if (pisos[key]) return pisos[key];
    Object.keys(pisos).forEach(function (k) { if (k.indexOf('luz:') === 0) delete pisos[k]; });   // cambia con quién trabaja: no se acumulan
    var zz = pisos.zonas || (pisos.zonas = zonas()), I = new Float32Array(W * H), Z = zz.Z, piso = [0];
    zz.lista.forEach(function (z) { piso[z.id] = z.pasillo ? .12 : .22; });   // luz mínima de cada zona, en toda la zona
    for (var o0 = 0; o0 < I.length; o0++) I[o0] = piso[Z[o0]] || 0;
    function charco(id, cx, cy, rx, ry, fuerza) {
      var bx0 = Math.max(0, Math.floor(cx - rx)), bx1 = Math.min(W - 1, Math.ceil(cx + rx)), by0 = Math.max(0, Math.floor(cy - ry)), by1 = Math.min(H - 1, Math.ceil(cy + ry));
      for (var y = by0; y <= by1; y++) for (var x = bx0; x <= bx1; x++) {
        var o = y * W + x; if (Z[o] !== id) continue;
        var dx = (x - cx) / rx, dy = (y - cy) / ry, d = Math.sqrt(dx * dx + dy * dy), v = (d >= 1 ? 0 : 1 - d * d) * fuerza;
        if (v > I[o]) I[o] = v;
      }
    }
    zz.lista.forEach(function (z) {
      var r = z.r, w = r[2] - r[0], h = r[3] - r[1], i, p;
      if (!z.pasillo) {   // salas: luces de techo, una cada ~5 baldosas, más las lámparas de la sala
        var n = Math.max(1, Math.round(w / 5)), ancho = w / n + PROF, cy = (r[1] + r[3]) / 2;
        for (i = 0; i < n; i++) { p = up(iso(r[0] + w * (i + .5) / n, cy), 8); charco(z.id, p[0], p[1], ancho * 12 * S * .62, ancho * 6 * S * .9, 1); }
        luces.forEach(function (l) { if (l.x < r[0] || l.x > r[2] || l.y < r[1] || l.y > r[3]) return; var q = up(iso(l.x, l.y), l.z * .4); charco(z.id, q[0], q[1], l.r * 12 * S * 1.2, l.r * 6 * S * 1.5, 1.15); });
      } else {            // pasillos: luz pareja (los spots dejaban anillos sobre las paredes)
        for (var o3 = 0; o3 < I.length; o3++) if (Z[o3] === z.id) I[o3] = .3;
      }
    });
    /* cada monitor de quien está trabajando tira un charco frío sobre su escritorio y su persona */
    var Bl = new Float32Array(W * H);
    conMonitor.forEach(function (id) {
      var p = puestos[id], q = up(iso(p.x, p.y + (p.mira === '+y' ? .45 : -.45)), 9), zid = Z[R(q[1]) * W + R(q[0])], rx = 1.3 * 12 * S, ry = 1.3 * 6 * S * 1.6;
      for (var y = Math.max(0, R(q[1] - ry)); y <= Math.min(H - 1, R(q[1] + ry)); y++) for (var x = Math.max(0, R(q[0] - rx)); x <= Math.min(W - 1, R(q[0] + rx)); x++) {
        var o2 = y * W + x; if (Z[o2] !== zid) continue; var ddx = (x - q[0]) / rx, ddy = (y - q[1]) / ry, d2 = ddx * ddx + ddy * ddy; if (d2 < 1) Bl[o2] = Math.max(Bl[o2], 1 - d2); }
    });
    /* la luz va en 4 escalones; solo en el borde entre dos, un tramado 2×2 fijo, que escalado a entero se ve pixel y no ruido */
    var BAYER = [0, .5, .75, .25], esc = function (v, x, y) { var n = 4, s = v * n, b = Math.floor(s), ed = (s - b - .78) / .22; return Math.min(n, b + (ed > 0 && ed > BAYER[(x & 1) + 2 * (y & 1)] ? 1 : 0)) / n; };
    var t = hex(F.tint), c = hex('#fff1dc'), cb = hex('#9cc4ff'), k = .8 * F.glow, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), dd = img.data;
    for (var o = 0, j = 0; o < I.length; o++, j += 4) { var xx = o % W, yy = (o / W) | 0, m = esc(Math.min(1, I[o]), xx, yy) * k;
      var r0 = t[0] + (c[0] - t[0]) * m, g0 = t[1] + (c[1] - t[1]) * m, b0 = t[2] + (c[2] - t[2]) * m;
      if (Bl[o] > 0) { var mb = esc(Bl[o], xx, yy) * .95 * F.glow; r0 += (cb[0] - r0) * mb; g0 += (cb[1] - g0) * mb; b0 += (cb[2] - b0) * mb; }
      dd[j] = r0; dd[j + 1] = g0; dd[j + 2] = b0; dd[j + 3] = 255; }
    ctx.putImageData(img, 0, 0); pisos[key] = cv; return cv;
  }

  /* ---------- etiquetas ---------- */
  function etiqueta(tipo, texto, color) {
    var el = document.createElement('div'); el.className = 'etq etq-' + tipo;
    var d = document.createElement('div'); d.className = 'etq-in'; el.appendChild(d);
    if (color) { var p = document.createElement('i'); p.style.background = color; d.appendChild(p); }
    var s = document.createElement('span'); s.textContent = texto; d.appendChild(s);
    capa.appendChild(el); var e = { el: el, wx: 0, wy: 0, z: 0, oculta: false }; etiquetas.push(e); return e;
  }
  var VERBO = { pensando: 'pensando', leyendo: 'leyendo', escribiendo: 'escribiendo', buscando: 'buscando', consultando: 'consultando a', trabajando: 'trabajando', armando: 'armando' };
  function armarEtiquetas() {
    etiquetas.forEach(function (e) { if (e.el.parentNode) e.el.parentNode.removeChild(e.el); }); etiquetas = []; etqSalas = [];
    salas.forEach(function (s) { var e = etiqueta('sala', s.tipo === 'recepcion' && textoCartel(oficinaNombre, 2.6) ? 'Recepción' : s.nombre, s.tipo === 'depto' ? s.color : null); e.sala = s; e.wx = s.r[0] + .5; e.wy = s.r[1] + .3; e.z = 18; etqSalas.push(e); s.etq = e; });
    /* con secretaría, la recepción no lleva el cartel del Creador: se le pide a ella (docs/plan-secretaria-creadora.md) */
    if (recepcion && !(App.secretaria && App.secretaria())) { var c = etiqueta('sala', 'Armar con el Creador', '#f2c14e'); c.wx = recepcion.x - .4; c.wy = recepcion.y - .6; c.z = 16; c.creador = true; }
    Object.keys(figs).forEach(function (id) { var f = figs[id];
      f.etqNombre = etiqueta('agente', f.yo ? 'Vos' : f.a.nombre || id, null); f.etqNombre.fig = f;
      if (!f.yo) {
        f.etqTarea = etiqueta('tarea', '', null); var d = f.etqTarea.el.firstChild; while (d.firstChild) d.removeChild(d.firstChild);
        f.etqTarea.titulo = document.createElement('b'); f.etqTarea.detalle = document.createElement('small'); d.appendChild(f.etqTarea.titulo); d.appendChild(f.etqTarea.detalle); f.etqTarea.fig = f;
        f.etqFaro = etiqueta('faro', '', null); var df = f.etqFaro.el.firstChild; while (df.firstChild) df.removeChild(df.firstChild); df.appendChild(document.createElement('b')); f.etqFaro.fig = f;
      }
    });
    /* la sala de reuniones avisa cuando una reunión te espera (como el escritorio avisa lo que hay para revisar) */
    var salaReu = salas.filter(function (s) { return s.tipo === 'reunion'; })[0]; etqReunion = null;
    if (salaReu) { etqReunion = etiqueta('bandeja', 'Te esperan', null); var ir = document.createElement('i'); etqReunion.el.firstChild.insertBefore(ir, etqReunion.el.firstChild.firstChild);
      etqReunion.el.classList.add('etq-reunion-espera'); etqReunion.wx = (salaReu.r[0] + salaReu.r[2]) / 2; etqReunion.wy = salaReu.r[1] + 1.2; etqReunion.z = 24; }
    etqNovedades = null;
    if (corcho) { etqNovedades = etiqueta('sala', 'Novedades', null); etqNovedades.el.classList.add('etq-novedades'); etqNovedades.wx = LAT + .1; etqNovedades.wy = corcho.u - .15; etqNovedades.z = corcho.z + corcho.h / 2; }
    if (bandeja) { etqBandeja = etiqueta('bandeja', '', null); var ib = document.createElement('i'); etqBandeja.el.firstChild.insertBefore(ib, etqBandeja.el.firstChild.firstChild); etqBandeja.wx = bandeja.x; etqBandeja.wy = bandeja.y; etqBandeja.z = 22; }
    pintarEtiquetas();
  }
  function pintarEtiquetas() {
    Object.keys(figs).forEach(function (id) {
      var f = figs[id], t = f.bib ? (bibDatos.corriendo ? { estado: 'escribiendo', tarea: 'Bibliotecario', detalle: 'ordenando la memoria' } : null) : trabajo[id], hab = reunionActual.quien === id;
      var faro = f.bib ? (bibDatos.pendientes && !bibDatos.corriendo ? 'aviso' : null) : faroDe[id];
      if (f.etqNombre) { var vis = elegido === id || ocupados[id] || hab || (hover && hover.tipo === 'agente' && hover.id === id) || (hover && hover.tipo === 'yo' && f.yo) || (f.bib && hover && hover.id === 'bibliotecario');
        f.etqNombre.oculta = !vis || (t && !f.ruta && f.modo === 'puesto'); f.etqNombre.el.classList.toggle('activa', elegido === id); f.etqNombre.el.classList.toggle('ocupado', !!ocupados[id]); f.etqNombre.el.classList.toggle('hablando', hab); }
      if (f.etqTarea) { f.etqTarea.oculta = !t || f.modo !== 'puesto';
        if (t) { f.etqTarea.titulo.textContent = t.tarea || (t.origen === 'reunion' ? 'En reunión' : 'Trabajando'); f.etqTarea.detalle.textContent = t.detalle || ((VERBO[t.estado] || t.estado) + (t.objetivo ? ' ' + t.objetivo : '')); f.etqTarea.el.dataset.estado = t.estado; } }
      if (f.etqFaro) { f.etqFaro.oculta = !faro; f.etqFaro.el.firstChild.firstChild.textContent = faro === 'error' ? '!' : '•'; f.etqFaro.el.dataset.tipo = faro || ''; }
    });
    if (etqReunion) etqReunion.oculta = !reunionEspera;
    if (etqBandeja) { var n = muroDatos.sinRevisar || 0; etqBandeja.el.querySelector('span').textContent = n ? n + ' para revisar' : 'Bandeja al día'; etqBandeja.el.classList.toggle('al-dia', !n); }
    if (etqNovedades) etqNovedades.el.querySelector('span').textContent = novDatos.sinVer ? 'Novedades · ' + novDatos.sinVer + ' sin ver' : 'Novedades';
    etqSalas.forEach(function (e) { e.el.classList.toggle('hover', !!(hover && e.sala && hover.sala === e.sala)); });
  }
  function moverEtiquetas() {
    var dpr = window.devicePixelRatio || 1;
    etiquetas.forEach(function (e) {
      var x, y;
      if (e.fig) { var f = e.fig, alto = (f.sit && !f.ruta ? (drawChar.ALTO_SENTADO || 26) + 10 : (drawChar.ALTO || 43)) + 4;
        var extra = e.el.classList.contains('etq-tarea') ? 10 : e.el.classList.contains('etq-faro') ? 8 : 4; var p = iso(f.x, f.y); x = p[0]; y = p[1] - alto - extra; }
      else { var q = up(iso(e.wx, e.wy), e.z); x = q[0]; y = q[1]; }
      var sx = (x * cam.kv + cam.dx) / dpr, sy = (y * cam.kv + cam.dy) / dpr;
      var fuera = sx < -200 || sy < -60 || sx > vista.clientWidth + 200 || sy > vista.clientHeight + 60;
      /* el globito dice lo mismo que el faro siempre, y que la tarjeta en la vista general; de cerca la tarjeta sube para dejarlo ver */
      var cl = e.el.classList, oc = e.oculta || cl.contains('etq-faro') || ((cl.contains('etq-tarea') || cl.contains('etq-bandeja')) && enGeneral());
      /* el globo pixel ya dice «hay algo» (ícono y número): el cartel con el texto solo aparece al apuntarlo, no siempre.
         «Bandeja al día» queda fijo porque en ese caso no hay globo. */
      /* igual con la tarjeta de tarea: el globo (lápiz, lupa…) ya dice qué hace; la tarjeta con el detalle va al apuntarlo o elegirlo */
      if (!oc && cl.contains('etq-tarea') && e.fig) { var ti = e.fig.a.id; oc = !(elegido === ti || ocupados[ti] || (hover && (hover.tipo === 'agente' && hover.id === ti || e.fig.bib && hover.id === 'bibliotecario'))); }
      if (!oc && cl.contains('etq-bandeja') && !cl.contains('al-dia')) oc = !(hover && hover.tipo === (cl.contains('etq-reunion-espera') ? 'reunion' : 'entregables'));
      /* el corcho dice «Novedades» solo al apuntarlo (el globito ya avisa si hay algo sin ver) */
      if (!oc && cl.contains('etq-novedades')) oc = !(hover && hover.tipo === 'novedades');
      if (cl.contains('etq-tarea')) sy -= 24 / dpr * cam.kv;
      e.el.style.display = oc || fuera ? 'none' : '';
      if (!oc && !fuera) e.el.style.transform = 'translate(' + R(sx) + 'px,' + R(sy) + 'px)';
    });
    if (pin) { var pf = figs[pin.id];
      if (!pf || performance.now() > pin.hasta) { pin.el.remove(); pin = null; }
      else { var pp = iso(pf.x, pf.y), pa = (pf.sit && !pf.ruta ? (drawChar.ALTO_SENTADO || 26) + 10 : (drawChar.ALTO || 43)) + 6;
        pin.el.style.transform = 'translate(' + R((pp[0] * cam.kv + cam.dx) / dpr) + 'px,' + R(((pp[1] - pa) * cam.kv + cam.dy) / dpr) + 'px)'; pedir(); } }
  }
  /* «¿Dónde está?»: un pin como el de un mapa cae sobre la persona, la sigue si camina y se va solo */
  var pin = null;
  function marcar(id) {
    if (!figs[id] || !capa) return false;
    if (pin) pin.el.remove();
    var el = document.createElement('div'); el.className = 'pin-mapa';
    el.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M12 21s-6.5-5.8-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z" fill="#d6453a" stroke="#fff" stroke-width="1.4"/><circle cx="12" cy="9.8" r="2.4" fill="#fff"/></svg>';
    capa.appendChild(el); pin = { id: id, el: el, hasta: performance.now() + 2800 };
    enfocarAgente(id); moverEtiquetas(); pedir(); return true;
  }
  /* el panel de la izquierda cambió de ancho: si había alguien enfocado, se vuelve a centrar en el hueco nuevo */
  function margen(px) {
    px = Math.round(px || 0); if (px === margenIzq) return;   // lo tapado a la izquierda (la ventana de sección)
    margenIzq = px;
    if (elegido && figs[elegido]) enfocarAgente(elegido); else if (enGeneral()) irCamara(encuadreGeneral());
  }

  /* ---------- cámara ---------- */
  /* cam.k es el zoom; puede quedar fraccionario mientras se pellizca, y al soltar se acomoda al entero más cercano
     (el pixel art se ve nítido en múltiplos enteros). kMin es el encuadre general: si el mundo no entra ni a 1×,
     es la escala que lo hace entrar entero */
  var cam = { cx: 0, cy: 0, k: 1, kv: 1, dx: 0, dy: 0 }, kLejos = 1, kMin = 1, kCerca = 3, tween = null, inercia = null, camSucia = false, cw = 1, ch = 1;
  /* px (CSS) tapados por un panel a la izquierda: la cámara centra en el hueco que queda a la derecha */
  var margenIzq = 0;
  function corrimiento(k) { return margenIzq / 2 * (window.devicePixelRatio || 1) / (k || 1); }
  function encuadreGeneral() { return { cx: W / 2 - corrimiento(kMin), cy: H / 2 - 10, k: kMin }; }
  function enGeneral() { return cam.k <= kMin + 1e-3; }
  function kMax() { return kCerca + 3; }
  function acotarK(k) { return Math.max(kMin, Math.min(kMax(), k)); }
  function ajustar() {
    if (!vista) return;
    var dpr = window.devicePixelRatio || 1, cssW = cont.clientWidth || 800, cssH = cont.clientHeight || 600, era = enGeneral();
    cw = vista.width = Math.max(1, R(cssW * dpr)); ch = vista.height = Math.max(1, R(cssH * dpr));
    var fit = Math.min(cw / W, ch / H);
    kLejos = Math.max(1, Math.min(Math.floor(cw / W), Math.floor(ch / H)));
    kMin = fit < 1 ? (fit > .9 ? 1 : fit) : kLejos;   // si casi entra, a 1× (nítido) y se recortan unos píxeles del margen
    kCerca = Math.max(kLejos + 1, Math.floor(cw / 420));
    if (era || cam.k < kMin) cam.k = kMin; else if (cam.k > kMax()) cam.k = kMax();
    limitar(); presentar(); if (items.length) pedir(); else sucio = true;   // antes de construir no hay mundo que dibujar
  }
  function calcular() { var k = cam.k; cam.kv = k; cam.dx = R(cw / 2 - cam.cx * k); cam.dy = R(ch / 2 - cam.cy * k); }
  function presentar() {
    if (!vc) return;
    calcular(); camSucia = false;
    var k = cam.kv;
    vc.setTransform(1, 0, 0, 1, 0, 0); vc.clearRect(0, 0, cw, ch);
    vc.imageSmoothingEnabled = k < 1; vc.drawImage(mundo, cam.dx, cam.dy, W * k, H * k);
    moverEtiquetas();
  }
  /* la cámara cambió por un gesto: se recalcula ya (para que el próximo evento convierta bien las coordenadas) pero se
     dibuja una sola vez por cuadro, no en cada evento del dedo */
  function moverCam() { calcular(); camSucia = true; if (!pausado) despertar(); }
  function limitado(c) { var k = c.k, hw = cw / 2 / k, hh = ch / 2 / k;
    return { cx: Math.max(Math.min(hw, W / 2), Math.min(Math.max(W - hw, W / 2), c.cx)), cy: Math.max(Math.min(hh, H / 2), Math.min(Math.max(H - hh, H / 2), c.cy)), k: k }; }
  function limitar() { var c = limitado(cam); cam.cx = c.cx; cam.cy = c.cy; }
  /* encuadre con zoom k que deja el punto del mundo (wx, wy) bajo el punto de pantalla (px0, py0) */
  function anclar(k, px0, py0, wx, wy) { return limitado({ cx: wx - (px0 - cw / 2) / k, cy: wy - (py0 - ch / 2) / k, k: k }); }
  function irCamara(to, dur) { inercia = null; if (reducido) { Object.assign(cam, to); tween = null; } else tween = { from: { cx: cam.cx, cy: cam.cy, k: cam.k }, to: to, t0: performance.now(), dur: dur || 650 }; pedir(); }
  function encuadrar() { irCamara(encuadreGeneral()); }
  function enfocar(x, y) { var p = iso(x, y); irCamara({ cx: p[0] - corrimiento(kCerca), cy: p[1] - 24, k: kCerca }); return true; }
  function enfocarAgente(id) { var f = figs[id]; if (!f) return false; return enfocar(f.x, f.y); }
  function enfocarLugar(tipo) {
    if (tipo === 'entregables' && bandeja) { var p = iso(bandeja.x, bandeja.y); irCamara({ cx: p[0], cy: p[1] - 20, k: kCerca + 1 }); return true; }
    if (tipo === 'creador' && recepcion) return enfocar(recepcion.x, recepcion.y);
    var t = tipo === 'yo' ? 'direccion' : tipo, s = salas.filter(function (r) { return r.tipo === t; })[0];
    if (!s) return false; return enfocar((s.r[0] + s.r[2]) / 2, (s.r[1] + s.r[3]) / 2);
  }

  /* ---------- entrada: clic, hover, zoom y arrastre ---------- */
  function aMundo(e) { var r = vista.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; return [((e.clientX - r.left) * dpr - cam.dx) / cam.kv, ((e.clientY - r.top) * dpr - cam.dy) / cam.kv]; }
  function aPiso(x, y) { var u = (x - N.OX) / (12 * S), v = (y - N.OY) / (6 * S); return [(u + v) / 2, (v - u) / 2]; }
  function golpe(e) {
    var m = aMundo(e), mejor = null;
    Object.keys(figs).forEach(function (id) { var f = figs[id]; if (f.sx == null) return;
      if (m[0] >= f.sx - 8 && m[0] <= f.sx + 8 && m[1] >= f.top && m[1] <= f.sy + 1 && (!mejor || f.x + f.y > mejor.f.x + mejor.f.y)) mejor = { f: f }; });
    if (mejor) return mejor.f.bib ? { tipo: 'biblioteca', id: 'bibliotecario' } : mejor.f.yo ? { tipo: 'yo' } : { tipo: 'agente', id: mejor.f.a.id };
    if (corcho) {   // el corcho en la pared (y su globito arriba): cuatro esquinas en pantalla
      var es = [up(iso(LAT, corcho.u), corcho.z), up(iso(LAT, corcho.u + corcho.w), corcho.z), up(iso(LAT, corcho.u), corcho.z + corcho.h), up(iso(LAT, corcho.u + corcho.w), corcho.z + corcho.h)];
      var xs = es.map(function (q) { return q[0]; }), ys = es.map(function (q) { return q[1]; });
      if (m[0] >= Math.min.apply(null, xs) - 2 && m[0] <= Math.max.apply(null, xs) + 2 && m[1] >= Math.min.apply(null, ys) - (novDatos.sinVer ? 26 : 2) && m[1] <= Math.max.apply(null, ys) + 2)
        return { tipo: 'novedades', texto: etqNovedades ? etqNovedades.el.textContent : 'Novedades' };
    }
    var w = aPiso(m[0], m[1]);
    if (bandeja && Math.abs(w[0] - bandeja.x - .15) < .4 && Math.abs(w[1] - bandeja.y - .1) < .4) return { tipo: 'entregables', texto: etqBandeja ? etqBandeja.el.textContent : '' };
    if (recepcion && Math.abs(w[0] - recepcion.x) < 1.2 && Math.abs(w[1] - recepcion.y + .5) < .8) return { tipo: 'creador' };
    var s = salas.filter(function (r) { return w[0] >= r.r[0] && w[0] <= r.r[2] && w[1] >= r.r[1] && w[1] <= r.r[3]; })[0];
    if (s && s.tipo !== 'depto' && s.tipo !== 'recepcion') return { tipo: s.tipo, sala: s };
    return null;
  }
  var ptrs = new Map(), arr = null, movido = false, pinch = null, acum = 0, centroGesto = null, finPellizco = 0;
  function aPantalla(x, y) { var r = vista.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; return [(x - r.left) * dpr, (y - r.top) * dpr]; }
  function empezarArrastre(x, y, t) { arr = { x: x, y: y, cx: cam.cx, cy: cam.cy, t: t, vx: 0, vy: 0, px: x, py: y }; }
  function empezarPinch() {
    var v = Array.from(ptrs.values()), m = aPantalla((v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2);
    tween = null; inercia = null; arr = null; movido = true;   // un toque con dos dedos no es un clic
    pinch = { d: Math.max(1, Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1])), k: cam.k, wx: (m[0] - cam.dx) / cam.kv, wy: (m[1] - cam.dy) / cam.kv };
    centroGesto = m;
  }
  /* al soltar todo: si el zoom quedó entre dos enteros se acomoda al más cercano, alrededor de donde estaban los dedos */
  function acomodarZoom() {
    var k = cam.k, nk = k < 1 ? k : Math.round(k);
    nk = acotarK(nk); if (Math.abs(nk - k) < 1e-3) return false;
    if (nk <= kMin + 1e-3) { irCamara(encuadreGeneral(), 220); return true; }
    var c = centroGesto || [cw / 2, ch / 2];
    irCamara(anclar(nk, c[0], c[1], (c[0] - cam.dx) / cam.kv, (c[1] - cam.dy) / cam.kv), 180); return true;
  }
  function conectar() {
    vista.addEventListener('wheel', function (e) {
      e.preventDefault();
      var dpr = window.devicePixelRatio || 1;
      if (!e.ctrlKey && e.deltaY % 1 !== 0 && Math.abs(e.deltaX) + Math.abs(e.deltaY) < 60 && !e.deltaMode) {   // trackpad con dos dedos: mover
        tween = null; inercia = null; cam.cx += e.deltaX * dpr / cam.kv; cam.cy += e.deltaY * dpr / cam.kv; limitar(); moverCam(); return; }
      var p = aPantalla(e.clientX, e.clientY);
      if (e.ctrlKey) {   // pellizco del trackpad: zoom continuo, y se acomoda al entero cuando se deja de pellizcar
        tween = null; inercia = null;
        var k = acotarK(cam.k * Math.exp(-e.deltaY * .01));
        Object.assign(cam, anclar(k, p[0], p[1], (p[0] - cam.dx) / cam.kv, (p[1] - cam.dy) / cam.kv)); moverCam();
        centroGesto = p; clearTimeout(finPellizco); finPellizco = setTimeout(function () { finPellizco = 0; acomodarZoom(); }, 160); return; }
      acum += e.deltaY; if (Math.abs(acum) < 40) return;
      zoom(paso(cam.k, acum < 0 ? 1 : -1), p[0], p[1]); acum = 0;
    }, { passive: false });
    vista.addEventListener('pointerdown', function (e) { vista.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 1) { movido = false; tween = null; inercia = null; empezarArrastre(e.clientX, e.clientY, e.timeStamp); }
      if (ptrs.size === 2) empezarPinch(); });
    vista.addEventListener('pointermove', function (e) {
      if (!ptrs.has(e.pointerId)) { if (e.pointerType === 'touch') return; var h = golpe(e); if (JSON.stringify(h && { t: h.tipo, i: h.id }) !== JSON.stringify(hover && { t: hover.tipo, i: hover.id })) { hover = h; vista.style.cursor = h ? 'pointer' : 'default'; pintarEtiquetas(); pedir(); if (cbPasar) cbPasar(h ? { tipo: h.tipo, id: h.id, texto: h.texto } : null); } return; }
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && ptrs.size >= 2) {   // pellizco: zoom continuo + mover con el punto medio de los dedos
        var v = Array.from(ptrs.values()), d = Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]), m = aPantalla((v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2);
        Object.assign(cam, anclar(acotarK(pinch.k * d / pinch.d), m[0], m[1], pinch.wx, pinch.wy)); centroGesto = m; moverCam(); return; }
      if (arr) { var dx = e.clientX - arr.x, dy = e.clientY - arr.y; if (Math.abs(dx) + Math.abs(dy) > 6) movido = true;
        if (movido) { tween = null; var dp = window.devicePixelRatio || 1; cam.cx = arr.cx - dx * dp / cam.kv; cam.cy = arr.cy - dy * dp / cam.kv; limitar(); moverCam(); vista.style.cursor = 'grabbing';
          var dtm = e.timeStamp - arr.t; if (dtm > 0) { var a = Math.min(1, dtm / 50); arr.vx += ((e.clientX - arr.px) / dtm - arr.vx) * a; arr.vy += ((e.clientY - arr.py) / dtm - arr.vy) * a; }
          arr.t = e.timeStamp; arr.px = e.clientX; arr.py = e.clientY; } }
    });
    function soltar(e, cancelado) {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      if (ptrs.size === 1) {   // de dos dedos a uno: sigue arrastrando con el que quedó, sin saltos
        pinch = null; var q = Array.from(ptrs.values())[0]; empezarArrastre(q[0], q[1], e.timeStamp); return; }
      if (ptrs.size) return;
      var a = arr; arr = null; pinch = null; vista.style.cursor = hover ? 'pointer' : 'default';
      if (acomodarZoom()) return;
      /* inercia: si se soltó en movimiento, la vista sigue deslizándose y frena sola */
      if (!cancelado && !reducido && a && movido && e.timeStamp - a.t < 80 && Math.hypot(a.vx, a.vy) > .25) {
        var dp = window.devicePixelRatio || 1; inercia = { vx: -a.vx * dp / cam.kv, vy: -a.vy * dp / cam.kv, t: performance.now() }; pedir(); }
    }
    vista.addEventListener('pointerup', function (e) { var era = !movido && ptrs.size === 1; soltar(e); if (!era) return; var h = golpe(e); if (!h) return;
      if (h.tipo === 'agente') cbAgente(h.id); else cbLugar(h.tipo); });
    vista.addEventListener('pointercancel', function (e) { soltar(e, true); });
    vista.addEventListener('pointerleave', function () { if (hover) { hover = null; pintarEtiquetas(); pedir(); if (cbPasar) cbPasar(null); } });
  }
  /* un paso de la ruedita: al entero siguiente (o al encuadre general por abajo) */
  function paso(k, dir) {
    if (dir > 0) return k < 1 ? 1 : Math.floor(k + 1e-3) + 1;
    var n = Math.ceil(k - 1e-3) - 1; return n < 1 ? kMin : Math.max(n, kMin);
  }
  /* zoom de la ruedita: inmediato, como siempre en la compu. Con una animación, cada muesca de una ruedita rápida
     calculaba el paso desde el zoom a mitad de camino y apuntaba al mismo entero, así que la vista se quedaba trabada */
  function zoom(nk, px0, py0) {
    nk = acotarK(nk); if (Math.abs(nk - cam.k) < 1e-3) return;
    tween = null; inercia = null;
    Object.assign(cam, nk <= kMin + 1e-3 ? encuadreGeneral() : anclar(nk, px0, py0, (px0 - cam.dx) / cam.kv, (py0 - cam.dy) / cam.kv));
    moverCam();
  }
  function avanzarInercia(now) {
    var dt = Math.min(50, now - inercia.t); inercia.t = now;
    var ax = cam.cx, ay = cam.cy; cam.cx += inercia.vx * dt; cam.cy += inercia.vy * dt; limitar();
    if (cam.cx === ax) inercia.vx = 0; if (cam.cy === ay) inercia.vy = 0;   // chocó con el borde
    var fr = Math.pow(.996, dt); inercia.vx *= fr; inercia.vy *= fr;
    if (Math.hypot(inercia.vx, inercia.vy) * cam.kv < .03) inercia = null;
  }

  /* ---------- ciclo ---------- */
  function pedir() { sucio = true; if (pausado) return; despertar(); }
  function despertar() { if (dormido) { clearTimeout(dormido); dormido = 0; } if (!raf) raf = requestAnimationFrame(cuadro); }
  function cuadro(now) {
    raf = 0; if (pausado) return;
    var mover = !!tween || !!inercia || camSucia;
    if (tween) { var p = Math.min(1, (now - tween.t0) / (tween.dur || 650)), e = 1 - Math.pow(1 - p, 3), f = tween.from, to = tween.to;
      cam.cx = f.cx + (to.cx - f.cx) * e; cam.cy = f.cy + (to.cy - f.cy) * e; cam.k = p < 1 ? f.k + (to.k - f.k) * e : to.k; if (p >= 1) tween = null; }
    if (inercia) avanzarInercia(now);
    var dt = ultimo ? Math.min(.1, (now - ultimo) / 1000) : 0; ultimo = now;
    Object.keys(figs).forEach(function (id) { avanzar(figs[id], dt); });
    if (now - ultimoRevisar > 1000) { ultimoRevisar = now; revisar(now); }
    /* el mundo se vuelve a dibujar solo si algo cambió o si toca el siguiente cuadro de la animación (cada 125 ms);
       y se copia a la pantalla solo si se redibujó o se movió la cámara: repetir el mismo cuadro 120 veces por segundo
       era lo que hacía arrastrar la app */
    var t2 = Math.floor(now / 125), animado = !reducido && t2 !== T;
    if (now - ultimoTick > 60 && (sucio || animado)) { ultimoTick = now; T = t2; sucio = false; render(now); mover = true; }   // render puede volver a marcarlo (piezas en viaje)
    if (mover) presentar();
    /* con la cámara quieta, nadie caminando y nada pendiente, no hace falta despertarse en cada refresco de pantalla
       (120 por segundo): se duerme hasta el próximo cuadro de la animación, o un segundo si no hay animación.
       pedir() lo despierta antes si cambia algo */
    var ocupado = tween || inercia || sucio || Object.keys(figs).some(function (id) { return figs[id].ruta; });
    if (ocupado) { raf = requestAnimationFrame(cuadro); return; }
    ultimo = 0;
    var ahora = performance.now(), espera = reducido ? 1000 : 125 - (ahora % 125) + 1;
    dormido = setTimeout(function () { dormido = 0; if (!pausado) despertar(); }, espera);
  }

  /* ---------- interfaz pública ---------- */
  function iniciar(contenedor) {
    cont = contenedor;
    vista = document.createElement('canvas'); vista.className = 'lienzo-oficina lienzo-pixel'; vista.style.width = '100%'; vista.style.height = '100%';
    capa = document.createElement('div'); capa.className = 'capa-oficina';
    cont.appendChild(vista); cont.appendChild(capa);
    vc = vista.getContext('2d');
    mundo = document.createElement('canvas'); g = mundo.getContext('2d'); N.g = g;
    conectar();
    ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach(function (ev) { window.addEventListener(ev, function () { ultimaActividad = performance.now(); }, { passive: true, capture: true }); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') ultimaActividad = performance.now(); });
    if (window.ResizeObserver) new ResizeObserver(ajustar).observe(cont); else window.addEventListener('resize', ajustar);
    ajustar(); return true;
  }
  function construir(oficina, perfil) {
    try {
      oficina = oficina || {}; oficinaNombre = oficina.nombre || '';
      deptoColor = {}; (oficina.departamentos || []).forEach(function (d) { deptoColor[d.id] = d.color; });
      planificar(oficina, perfil);
      var oxNuevo = FY * 12 * S + 40, wN = R(oxNuevo + FX * 12 * S + 40), oyN = WH * S + 34, hN = R(oyN + (FX + FY) * 6 * S + 46);
      var cambio = wN !== W || hN !== H;
      N.OX = oxNuevo; N.OY = oyN; W = wN; H = hN; mundo.width = W; mundo.height = H; N.g = g; pisos = {};
      amueblar(perfil);
      var vivos = {};
      (oficina.agentes || []).forEach(function (a) { var p = puestos[a.id]; if (!p) return; var f = figura(a, Object.assign({ sit: true }, p)); f.semilla = hashStr(a.id) % 97; vivos[a.id] = 1; });
      if (despacho) { figura({ id: '__yo', nombre: (perfil && perfil.nombre) || 'Vos', avatar: perfil && perfil.avatar }, Object.assign({ sit: true }, despacho), true); vivos.__yo = 1; }
      if (puestoBib) { figura({ id: BIB_ID, nombre: 'Bibliotecario', avatar: BIB_AVATAR }, puestoBib).semilla = 7; vivos[BIB_ID] = 1; }
      Object.keys(figs).forEach(function (id) { if (!vivos[id]) delete figs[id]; });
      /* si estabas de visita y el agente cambió de lugar, revisarYo te lleva adonde está ahora */
      var yo = figs.__yo, ag = elegido && figs[elegido];
      if (yo && yo.modo === 'visita' && !yo.ruta) { var v = ag && visitaDe(ag); if (!v || !yo.spot || !mismoLugar(v, yo.spot)) yo.destYo = ''; }
      armarEtiquetas();
      /* cambiar el tamaño del lienzo lo deja en blanco: se redibuja ya, antes de mostrarlo, en lugar de esperar al
         próximo cuadro (si no, cada cambio de un agente dejaba la oficina vacía un instante: «pestañeaba») */
      var ahora = performance.now(); ultimoTick = ahora; T = Math.floor(ahora / 125); render(ahora); sucio = false;
      if (cambio || !cam.k) Object.assign(cam, encuadreGeneral());
      ajustar(); revisar(performance.now()); pedir();
      return Promise.resolve();
    } catch (e) { return Promise.reject(e); }
  }
  function actividad(mapa) { trabajo = mapa || {}; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  function faros(mapa) { faroDe = mapa || {}; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  function ocupado(id, si) { if (si) ocupados[id] = true; else delete ocupados[id]; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  function elegir(id) { if ((id || null) !== elegido) elegidoDesde = performance.now(); elegido = id || null; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  function reunion(ids, quien) { reunionActual = { ids: (ids || []).slice(0, 10), quien: quien || null }; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  function finReunion() { reunion([], null); }
  /* `si`: hay una reunión esperándote (avisos.js). Muestra «Te esperan» sobre la sala */
  function salaEspera(si) { if (reunionEspera === !!si) return; reunionEspera = !!si; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  /* cuántos cambios que entraron a la oficina no viste (novedades.js): el globito del corcho de la recepción */
  function novedades(sinVer) { sinVer = sinVer || 0; if (sinVer === novDatos.sinVer) return; novDatos = { sinVer: sinVer }; pintarEtiquetas(); pedir(); }
  function muro(entregas, sinRevisar) { muroDatos = { entregas: entregas || [], sinRevisar: sinRevisar || 0 }; pintarEtiquetas(); revisar(performance.now()); pedir(); }
  /* lo que sabe la Biblioteca de la memoria: {corriendo, propuesta, choques} (lo mismo que devuelve /api/memoria) */
  function bibliotecario(st) {
    st = st || {};
    var nuevo = { corriendo: !!st.corriendo, pendientes: (st.choques || 0) + (st.propuesta ? 1 : 0) };
    if (nuevo.corriendo === bibDatos.corriendo && nuevo.pendientes === bibDatos.pendientes) return;
    bibDatos = nuevo; pintarEtiquetas(); revisar(performance.now()); pedir();
  }
  function pausar(si) { pausado = !!si; if (pausado && dormido) { clearTimeout(dormido); dormido = 0; } if (!pausado) pedir(); }

  return {
    iniciar: iniciar, construir: construir, alElegirAgente: function (fn) { cbAgente = fn || function () {}; }, alElegirLugar: function (fn) { cbLugar = fn || function () {}; },
    alPasar: function (fn) { cbPasar = fn; }, elegir: elegir, ocupado: ocupado, reunion: reunion, finReunion: finReunion, encuadrar: encuadrar, actividad: actividad,
    faros: faros, salaEspera: salaEspera, enfocar: function (x, z) { return enfocar(x, z); }, enfocarAgente: enfocarAgente, margen: margen, marcar: marcar, enfocarLugar: enfocarLugar, muro: muro, novedades: novedades, pieza: pieza, pedir: pedir, pausar: pausar, bibliotecario: bibliotecario,
    pixel: true, _estado: function () { return { salas: salas.length, figuras: Object.keys(figs).length, items: items.length, W: W, H: H, cam: cam, fase: FASE && FASE.k,
      caminando: Object.keys(figs).filter(function (id) { return figs[id].ruta; }).length, dormido: !!dormido, piezas: piezas.length }; }
  };
})();
