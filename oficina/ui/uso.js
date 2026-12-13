/* Medidor del uso del plan de Claude (ventana de 5 horas y semanal): un chip en la barra de herramientas que se abre
   en un popover con las barras, cuándo se reinicia cada ventana y a qué ritmo venís. Los datos salen de /api/uso-claude. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var CADA_MS = 120000;
  var VENTANAS = [
    { clave: 'cinco_horas', corto: '5 horas', nombre: 'Últimas 5 horas', largo: 5 * 3600 },
    { clave: 'semana', corto: 'semana', nombre: 'Semana', largo: 7 * 86400 },
    { clave: 'semana_opus', corto: null, nombre: 'Semana, solo Opus', largo: 7 * 86400 },
  ];
  var MOTIVOS = {
    sin_sesion: 'No encontré tu cuenta de Claude en esta compu. Abrí «claude» en la terminal e iniciá sesión.',
    vencido: 'Tu sesión de Claude venció. Se renueva sola la próxima vez que trabaje un agente (o al abrir «claude» en la terminal).',
    error: 'Tu cuenta de Claude no respondió. Pruebo de nuevo en un rato.',
  };
  var uso = null, chip = null, txt = null, mini = null;
  var gasto = {};   // US$ que gastó esta oficina en cada ventana (de /api/costos)
  var tasas = null; // puntos del plan por dólar, por ventana (de /api/costos): una estimación medida con Opus
  var ORIGEN = {
    chat: 'Chats', tarea: 'Tareas', reunion: 'Reuniones', sintesis: 'Actas de reuniones', flujo: 'Flujos', consulta: 'Consultas entre agentes',
    memoria: 'Memoria', 'memoria-preguntar': 'Preguntas a la memoria', biblioteca: 'Biblioteca', creador: 'Creador', borrador: 'Borradores',
    'borrador-flujo': 'Borradores de flujos', 'chat-tareas': 'Chats de tareas', 'chat-skill': 'Skills propias', cambios: 'Cambios', juez: 'Juez de decisiones',
    encargo: 'Encargos', accion: 'Acciones', parte: 'Parte del día', pedido: 'Pedidos', espera: 'Esperas', secretaria: 'Secretaría',
    importacion: 'Importaciones', aprendizajes: 'Para recordar', 'aprendizajes-skill': 'Skills aprendidas', sugerencia: 'Sugerencias de respuesta',
    'memoria-limpieza': 'Limpieza de la memoria', 'proyectos-buscar': 'Búsqueda de proyectos', 'proyecto-revision': 'Revisión de proyectos',
    ambientes: 'Ambientes', contexto: 'Medir el contexto', conectores: 'Conectores', 'sondeo-skills': 'Sondeo de skills', tema: 'Temas de Hablar',
  };
  /* en singular, para la bajada de cada trabajo del detalle */
  var ORIGEN1 = {
    chat: 'Charla', tarea: 'Tarea', reunion: 'Reunión', sintesis: 'Acta', flujo: 'Paso de un flujo', consulta: 'Consulta', encargo: 'Encargo',
    'chat-tareas': 'Charla de tareas', 'chat-skill': 'Skill propia', cambios: 'Cambios', juez: 'Juez', secretaria: 'Secretaría', parte: 'Parte',
    aprendizajes: 'Para recordar', creador: 'Creador', biblioteca: 'Biblioteca', memoria: 'Memoria', sugerencia: 'Sugerencia', accion: 'Acción', pedido: 'Pedido', tema: 'Tema de Hablar',
  };
  /* sin título: lo que dice el prefijo de la referencia de una corrida interna («secretaria:…», «parte:…») */
  var PREFIJO = { secretaria: 'Trabajo de la secretaría', 'secretaria-importar': 'Importación de la secretaría', 'secretaria-orden': 'Orden de la secretaría',
    'secretaria-averiguar': 'Averiguación de la secretaría', parte: 'Parte del día', encargo: 'Encargo', coord: 'Coordinación', delegar: 'Delegación',
    flujo: 'Paso de un flujo', accion: 'Acción', pedido: 'Pedido', espera: 'Espera', vigia: 'Revisión de una espera' };
  function sinTitulo(t, tipo) { var pre = t.ref.split(':')[0]; return t.ref.indexOf(':') > 0 && PREFIJO[pre] ? PREFIJO[pre] : tipo; }
  var NIVEL = { rapido: 'Rápido', equilibrado: 'Equilibrado', potente: 'Potente', '': 'Sin dato (trabajos internos o anteriores)' };
  function usd(n) { return 'US$ ' + (n >= 10 ? n.toFixed(0) : n.toFixed(2)).replace('.', ','); }
  /* los dólares de la oficina en puntos del plan (estimado); null si no hay tasa para esa ventana */
  function puntosDe(clave, dolares) { return tasas && tasas[clave] > 0 && typeof dolares === 'number' ? dolares * tasas[clave] : null; }
  /* los puntos de esta oficina en una ventana: los que calcula la oficina con la tasa del nivel de cada trabajo (modo
     medición) o, si no vinieron, los dólares por la tasa general */
  var ptsOfi = {};
  function ptsVentana(clave) { return typeof ptsOfi[clave] === 'number' ? ptsOfi[clave] : puntosDe(clave, gasto[clave]); }
  /* «≈ 12 puntos», «≈ 1 punto», «menos de 1 punto»: nunca un número que parezca más exacto de lo que es */
  function txtPuntos(p) {
    if (p < 0.5) return 'menos de 1 punto';
    var n = Math.round(p);
    return '≈ ' + n + (n === 1 ? ' punto' : ' puntos');
  }
  function num1(p) { return p < 0.05 ? '< 0,1' : (p < 10 ? p.toFixed(1) : String(Math.round(p))).replace('.', ','); }
  /* desde cuándo corre una ventana (epoch en segundos): el reinicio menos su largo; sin reinicio, hace `largo` */
  function desdeDe(w, v) {
    var t = v && Date.parse(v.reinicia);
    return (t && !isNaN(t) ? t / 1000 - w.largo : Date.now() / 1000 - w.largo);
  }

  /* lo estimado de esta oficina dentro de lo usado de una ventana, en puntos del plan (0 si no hay dato) */
  function ofiDe(clave, p) {
    var g = gasto[clave], pts = ptsVentana(clave);
    return pts !== null && g > 0 ? Math.min(Math.min(100, p), pts) : 0;
  }
  function pct(v) { return v && typeof v.pct === 'number' ? Math.round(v.pct) : null; }
  function clase(v) { return !v ? '' : v.estado === 'limite' ? 'limite' : v.estado === 'cerca' ? 'cerca' : ''; }

  /* «en 2 h 13 min» si falta menos de un día; si no, «el jueves 14:00» */
  function cuando(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return '';
    var s = Math.max(0, (t - Date.now()) / 1000);
    var min = Math.max(1, Math.round(s / 60));
    if (min < 60) return 'en ' + min + ' min';
    if (min < 1440) return 'en ' + Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
    var d = new Date(t);
    return 'el ' + d.toLocaleDateString('es', { weekday: 'long' }) + ' ' + App.hora(d);
  }

  /* A este ritmo: con lo usado desde que empezó la ventana, ¿se termina antes del reinicio? */
  function ritmo(v, largo) {
    var p = v && v.pct, t = v && Date.parse(v.reinicia);
    if (typeof p !== 'number' || !t || isNaN(t)) return null;
    var resta = (t - Date.now()) / 1000, paso = largo - resta;
    if (p >= 100) return { txt: 'Llegaste al tope. Se libera ' + cuando(v.reinicia) + '.', mal: true };
    if (paso < largo * 0.05 || p <= 0) return null;
    var porSeg = p / paso, alFinal = p + porSeg * resta;
    if (alFinal < 100) return { txt: 'Si seguís a este ritmo, llegás al reinicio con ~' + Math.round(alFinal) + '% usado.' };
    return { txt: 'Si seguís a este ritmo, se termina ' + cuando(new Date(Date.now() + (100 - p) / porSeg * 1000).toISOString()) + ', antes del reinicio.', mal: true };
  }

  function pintarChip() {
    if (!txt) return;
    // con OpenCode no se usa tu plan de Claude: el medidor no dice nada útil
    chip.hidden = !!(App.esOpenCode && App.esOpenCode());
    if (chip.hidden) return;
    App.vaciar(txt); App.vaciar(mini);
    chip.classList.remove('cerca', 'limite');
    var partes = VENTANAS.filter(function (w) { return w.corto && uso && pct(uso[w.clave]) !== null; });
    chip.classList.add('calmo');
    if (!partes.length) { txt.appendChild(h('span.uso-nada', '—')); chip.title = 'Uso de Claude'; return; }
    var peor = '';
    partes.forEach(function (w, i) {
      var v = uso[w.clave], c = clase(v);
      if (c === 'limite' || (c === 'cerca' && peor !== 'limite')) peor = c;
      if (i) txt.appendChild(h('span.uso-sep.btn-txt', '·'));
      txt.appendChild(h('span.uso-val' + (c ? '.' + c : '') + (i ? '.btn-txt' : ''), h('span.btn-txt', w.corto + ' '), pct(v) + '%'));
    });
    // las dos barritas del chip compacto (arriba 5 horas, abajo semana): lo usado en gris y, al final, lo de la oficina
    partes.forEach(function (w) {
      var v = uso[w.clave], p = Math.min(100, pct(v)), c = clase(v), ofi = ofiDe(w.clave, p);
      var b = h('span.uso-barra' + (c ? '.' + c : ''), h('i', { style: { width: Math.max(0, p - ofi) + '%' } }));
      if (ofi > 0) b.appendChild(h('i.of', { style: { width: ofi + '%' } }));
      mini.appendChild(b);
    });
    if (peor) { chip.classList.add(peor); chip.classList.remove('calmo'); }
    chip.title = 'Uso de Claude: ' + partes.map(function (w) { return w.nombre.toLowerCase() + ' ' + pct(uso[w.clave]) + '%'; }).join(', ');
  }

  function contenido() {
    var filas = [], hayPuntos = false;
    VENTANAS.forEach(function (w) {
      var v = uso && uso[w.clave], p = pct(v);
      if (p === null) return;
      var r = ritmo(v, w.largo), c = clase(v);
      var g = gasto[w.clave], pts = ptsVentana(w.clave);
      // la barra con dos tramos: lo que ya estaba usado y, dentro de lo usado, la parte estimada de esta oficina
      var ofi = ofiDe(w.clave, p);
      if (pts !== null && g > 0) hayPuntos = true;
      var barra = h('div.uso-barra' + (c ? '.' + c : ''), h('i', { style: { width: Math.max(0, Math.min(100, p) - ofi) + '%' } }));
      if (ofi > 0) barra.appendChild(h('i.of', { style: { width: ofi + '%' } }));
      var nota = typeof g !== 'number' ? null
        : g <= 0 ? h('div.uso-nota', 'De esta oficina: nada todavía')
        : pts !== null ? h('div.uso-nota.of', 'Esta oficina: ', h('b', txtPuntos(pts)), ' · ' + usd(g))
        : h('div.uso-nota', 'De esta oficina: ≈ ' + usd(g));
      filas.push(h('div.uso-fila',
        h('div.uso-cab', h('span', w.nombre), h('b' + (c ? '.' + c : ''), p + '%')),
        barra,
        v.reinicia ? h('div.uso-nota', 'Vuelve a cero ' + cuando(v.reinicia)) : null,
        nota,
        r ? h('div.uso-nota' + (r.mal ? '.mal' : ''), r.txt) : null));
    });
    var pie = [];
    if (hayPuntos) pie.push('Los puntos de la oficina son una estimación a partir de lo que gasta, no un dato de tu cuenta. El resto de la barra incluye todo lo demás que uses con Claude.');
    if (uso && uso.fuente === 'corridas') pie.push('Según lo último que informó Claude en el trabajo de un agente (' + App.hace(uso.actualizado) + ').');
    else if (uso && uso.actualizado) pie.push('Actualizado ' + App.hace(uso.actualizado) + '.');
    if (uso && uso.motivo && (!filas.length || uso.fuente === 'corridas')) pie.unshift(MOTIVOS[uso.motivo] || MOTIVOS.error);
    var recargar = h('button.btn.chico.icono', { title: 'Actualizar', onclick: function () { refrescar(true); } }, App.icono('recargar'));
    return h('div',
      h('div.uso-tit', h('b', 'Uso de Claude'), recargar),
      filas.length ? filas : h('div.uso-nota', uso ? '' : App.cargando('Trayendo tu uso…')),
      filas.length ? h('div.uso-acciones',
        h('button.btn.chico', { onclick: desglose }, 'En qué gasta la oficina'),
        h('button.btn.chico', { onclick: calculo }, '¿Y con otro modelo?'),
        App.Medicion ? h('button.btn.chico', { onclick: function () { if (cierre) cierre.cerrar(); App.Medicion.abrir(); } }, App.Medicion.enCurso() ? 'Midiendo…' : 'Medir') : null) : null,
      pie.length ? h('div.uso-pie', pie.join(' ')) : null);
  }

  /* ¿Y con otro modelo? Los tokens que gastó la oficina (guardados por corrida) a los precios de otro modelo. Un buscador
     sobre la lista entera de OpenRouter (por palabras, en el id o en el nombre: «sonnet», «gpt 5», «deepseek»); si el modelo
     no está, se escriben los precios a mano. */
  var catalogo = null, catalogoPedido = null;
  function precioCalc() { try { return JSON.parse(localStorage.getItem('uso.calc') || 'null') || {}; } catch (e) { return {}; } }
  function guardarCalc(o) { try { localStorage.setItem('uso.calc', JSON.stringify(o)); } catch (e) {} }
  /* para comparar: minúsculas, sin acentos, y guiones, barras, puntos y dos puntos como espacios («gpt-5.1» ≈ «gpt 5 1») */
  function plano(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  /* los modelos que tienen todas las palabras buscadas; primero los que empiezan con la búsqueda, después en el orden de la
     lista (los más nuevos primero) */
  function buscarModelos(q) {
    var pal = plano(q).split(' ').filter(Boolean);
    if (!pal.length || !catalogo) return [];
    var pq = pal.join(' ');
    return catalogo.map(function (x, i) {
      var txt = x._plano || (x._plano = plano(x.id) + ' ' + plano(x.nombre));
      if (!pal.every(function (p) { return txt.indexOf(p) >= 0; })) return null;
      var empieza = (' ' + txt).indexOf(' ' + pq) >= 0 ? 0 : 1;
      return { x: x, orden: empieza * 1e6 + i };
    }).filter(Boolean).sort(function (a, b) { return a.orden - b.orden; }).map(function (r) { return r.x; });
  }
  function costoTokens(t, pr) {
    var pl = typeof pr.cacheLeida === 'number' ? pr.cacheLeida : pr.entrada, pw = typeof pr.cacheEscrita === 'number' ? pr.cacheEscrita : pr.entrada;
    return (t.entrada * pr.entrada + t.cacheLeida * pl + t.cacheEscrita * pw + t.salida * pr.salida) / 1e6;
  }
  function calculadora(r, rango) {
    var t = r.tokens, total = r.total || 0;
    var guardado = precioCalc(), elegido = guardado.modelo || '', manual = guardado.manual || {};
    var campo = h('input.campo', { type: 'search', value: elegido, placeholder: 'Buscar un modelo: sonnet, gpt 5, deepseek…', spellcheck: 'false', autocomplete: 'off',
      'aria-label': 'Modelo para comparar' });
    var sugerencias = h('div.uso-calc-sug'), res = h('div.uso-calc-res'), manuales = h('div.uso-calc-precios');
    function pedirCatalogo() {
      if (catalogo || catalogoPedido) return;
      catalogoPedido = api.get('/api/motor/modelos?todos=1').then(function (m) {
        catalogo = m.modelos || [];
        pintarSug(); pintar();
      }).catch(function () { catalogoPedido = null; catalogo = []; pintar(); });
    }
    function delCatalogo(id) { return (catalogo || []).filter(function (m) { return m.id === id; })[0]; }
    function precioTxt(x) { return x.precio ? 'US$' + x.precio.entrada.toFixed(2) + ' entrada · US$' + x.precio.salida.toFixed(2) + ' salida' : 'Sin precio en la lista'; }
    function precio() {
      var x = delCatalogo(elegido);
      if (x && x.precio) return { pr: x.precio, origen: 'lista' };
      if (typeof manual.entrada === 'number' && typeof manual.salida === 'number') return { pr: manual, origen: 'manual' };
      return null;
    }
    function elegir(id) {
      elegido = id; campo.value = id;
      guardarCalc({ modelo: elegido, manual: manual });
      App.vaciar(sugerencias); pintar();
    }
    /* mientras se escribe: hasta 8 coincidencias para tocar; lo escrito a mano (un id que no está) también vale */
    function pintarSug() {
      App.vaciar(sugerencias);
      var q = campo.value.trim();
      if (!q || q === elegido) return;
      if (!catalogo) { sugerencias.appendChild(h('div.ayuda', 'Buscando la lista de modelos…')); return; }
      var hallados = buscarModelos(q);
      if (!hallados.length) { sugerencias.appendChild(h('div.ayuda', 'Ningún modelo de la lista coincide con «' + q + '». Probá con otra palabra, o tocá Enter para usarlo igual con precios a mano.')); return; }
      sugerencias.appendChild(App.caja(hallados.slice(0, 8).map(function (x) {
        return App.fila({ titulo: x.nombre || x.id, sub: precioTxt(x), title: x.id, alTocar: function () { elegir(x.id); }, flecha: false });
      })));
      if (hallados.length > 8) sugerencias.appendChild(h('div.ayuda', 'Y ' + (hallados.length - 8) + ' más: escribí otra palabra para afinar.'));
    }
    function num(el) { var v = parseFloat(String(el.value).replace(',', '.')); return isFinite(v) && v >= 0 ? v : undefined; }
    var pe = h('input.campo', { type: 'text', inputmode: 'decimal', placeholder: 'US$ por millón', value: manual.entrada !== undefined ? String(manual.entrada) : '' });
    var ps = h('input.campo', { type: 'text', inputmode: 'decimal', placeholder: 'US$ por millón', value: manual.salida !== undefined ? String(manual.salida) : '' });
    App.add(manuales, h('label', 'Entrada', pe), h('label', 'Salida', ps));
    function pintar() {
      var id = elegido, x = delCatalogo(id), escribiendo = campo.value.trim() !== id;
      manuales.hidden = !id || escribiendo || !!(x && x.precio) || !catalogo;
      res.hidden = escribiendo && !!campo.value.trim();
      App.vaciar(res);
      if (!id) { res.appendChild(h('div.ayuda', 'Buscá un modelo para ver cuánto habría gastado la oficina con él.')); return; }
      var p = precio();
      if (!p) { res.appendChild(h('div.ayuda', catalogo ? 'No encontré «' + id + '» en la lista de OpenRouter: escribí sus precios por millón de tokens.' : 'Buscando precios…')); return; }
      var calc = costoTokens(t, p.pr);
      // los tokens solo están en las corridas guardadas desde que existe el dato: lo cubierto se proyecta a todo lo gastado
      var cubre = t.usd > 0 ? Math.min(1, t.usd / total) : 0;
      var estimado = cubre > 0 ? calc / cubre : 0;
      var porMes = estimado * 30 / rango;
      App.add(res,
        h('div.uso-total', h('b', '≈ ' + usd(estimado)), h('span', 'con ' + (x && x.nombre || (App.modeloCorto ? App.modeloCorto(id) : id)) + ' · con Claude fue ' + usd(total))),
        h('div.uso-nota', 'Por mes, a este ritmo: ', h('b', '≈ ' + usd(porMes))),
        h('div.ayuda', cubre < 0.98
          ? 'Calculado con las ' + t.corridas + ' corridas que guardan sus tokens (' + Math.round(cubre * 100) + '% de lo gastado) y proyectado al resto.'
          : 'Calculado con los tokens de ' + t.corridas + ' corridas.'),
        typeof p.pr.cacheLeida !== 'number' ? h('div.ayuda', 'Sin precio de caché: la cuento como entrada normal, así que puede salir de más.') : null);
    }
    campo.addEventListener('focus', pedirCatalogo);
    campo.addEventListener('input', function () { pintarSug(); pintar(); });
    campo.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      var q = campo.value.trim(), hallados = buscarModelos(q);
      // Enter: el id exacto si está, si no la primera coincidencia; sin coincidencias, lo escrito (con precios a mano)
      if (q) elegir(delCatalogo(q) ? q : hallados.length ? hallados[0].id : q);
    });
    function alPrecio() { manual = { entrada: num(pe), salida: num(ps) }; guardarCalc({ modelo: elegido, manual: manual }); pintar(); }
    pe.addEventListener('input', alPrecio); ps.addEventListener('input', alPrecio);
    pedirCatalogo(); pintar();
    var cuerpo = !t || !(t.corridas > 0)
      ? h('div.ayuda', 'Todavía no hay datos: la oficina empezó a guardar los tokens de cada trabajo con esta versión. En cuanto corran agentes, acá aparece la cuenta.')
      : h('div.hoja-bloques', campo, sugerencias, manuales, res);
    return cuerpo;
  }

  /* Hoja de la calculadora: el período arriba y, abajo, la cuenta con el modelo que se elija. */
  function calculo() {
    if (cierre) cierre.cerrar();
    var hj = App.hoja({ titulo: '¿Y con otro modelo?', ancho: 520 });
    var rango = 30, pedido = 0, cont = h('div.hoja-bloques');
    var periodo = App.elegir({ forma: 'segmento', etiqueta: 'Período', valor: rango, ancho: true,
      opciones: [{ valor: 7, titulo: 'Últimos 7 días' }, { valor: 30, titulo: 'Últimos 30 días' }],
      alCambiar: function (v) { rango = v; cargar(); } });
    App.add(hj.cuerpo, h('div.hoja-bloques', periodo, cont));
    App.add(hj.pie, App.boton.listo(hj));
    function cargar() {
      var n = ++pedido;
      App.vaciar(cont).appendChild(App.cargando('Sumando…'));
      api.get('/api/costos?desde=' + Math.floor(Date.now() / 1000 - rango * 86400)).then(function (r) {
        if (n !== pedido) return;
        App.vaciar(cont).appendChild(r.tokens ? calculadora(r, rango) : h('div.ayuda', 'No pude traer los tokens.'));
      }).catch(function (e) { if (n === pedido) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
    }
    cargar();
  }

  function agente(id) { try { return App.agente(id) || null; } catch (e) { return null; } }   // sin oficina cargada
  /* puntos de la SEMANA que equivalen esos dólares: en 7 días, los de esa semana; en 30, por semana en promedio */
  /* `p`: los puntos de la semana que ya calculó la oficina (con la tasa de cada nivel); sin ellos, los dólares por la general */
  function ptsRango(d, rango, p) { if (typeof p !== 'number') p = puntosDe('semana', d); return p === null ? null : p / (rango / 7); }
  /* «≈ 4,2 pts · US$ 38» (o, sin tasa, el monto) */
  function montoTxt(d, rango, pts) { var p = ptsRango(d, rango, pts); return p !== null ? (p < 0.05 ? '' : '≈ ') + num1(p) + ' pts · ' + usd(d) : '≈ ' + usd(d); }
  /* una caja con una fila por agente o por tipo, de mayor a menor; en la bajada, una barra con su parte del mayor y los puntos
     estimados (o, sin tasa, el monto) */
  function cajaRango(obj, fila, rango, pts) {
    pts = pts || {};
    var ks = Object.keys(obj).filter(function (k) { return obj[k] > 0; }).sort(function (a, b) { return obj[b] - obj[a]; });
    if (!ks.length) return h('div.ayuda', 'Nada todavía.');
    var max = obj[ks[0]] || 1;
    return App.caja(ks.map(function (k) {
      return fila(k, h('span.uso-parte', h('span.uso-barra', h('i', { style: { width: Math.max(3, obj[k] / max * 100) + '%' } })), montoTxt(obj[k], rango, pts[k])));
    }));
  }

  /* Una pantalla más con el detalle de un agente (filtro.agente) o de un tipo de trabajo (filtro.origen): el total, los
     trabajos que más gastaron (con su título y cuántas veces corrieron) y en qué se fue: por tipo o por agente, y por modelo. */
  function detalle(hj, rango, filtro, nombre) {
    var hp = App.empujar(hj, { titulo: nombre, ancho: 520 });
    var cont = h('div.hoja-bloques', App.cargando('Sumando…'));
    App.add(hp.cuerpo, cont);
    App.add(hp.pie, App.boton.listo(hp));
    var q = '/api/costos/detalle?desde=' + Math.floor(Date.now() / 1000 - rango * 86400) +
      (filtro.agente !== undefined ? '&agente=' + encodeURIComponent(filtro.agente) : '') +
      (filtro.origen !== undefined ? '&origen=' + encodeURIComponent(filtro.origen) : '');
    api.get(q).then(function (r) {
      if (r.tasas) tasas = r.tasas;
      var porAgente = filtro.origen !== undefined;
      var ps = r.puntos && r.puntos.semana || {};   // el detalle de un tipo de trabajo se abre por agente
      var trabajos = (r.trabajos || []).map(function (t) {
        var tipo = ORIGEN1[t.origen] || ORIGEN[t.origen] || t.origen;
        var a = porAgente && t.agente ? agente(t.agente) : null;
        var bajada = [porAgente ? (a ? a.nombre : t.agente || 'Sin agente') : tipo];
        if (t.veces > 1) bajada.push(t.veces + ' veces');
        bajada.push(App.hace(t.ultimo));
        return App.fila({ marca: porAgente ? (a || 'personas') : undefined, titulo: t.titulo || sinTitulo(t, tipo),
          sub: h('span', bajada.join(' · ') + ' · ', h('b', montoTxt(t.usd, rango, t.pts))), sub2: true, title: t.titulo || t.ref || '' });
      });
      var resto = r.corridas - (r.trabajos || []).reduce(function (n, t) { return n + t.veces; }, 0);
      App.add(App.vaciar(cont),
        (function () {
          var tp = ptsRango(r.total || 0, rango, ps.total), veces = r.corridas + (r.corridas === 1 ? ' trabajo' : ' trabajos');
          return tp !== null
            ? h('div.uso-total', h('b', (tp < 0.05 ? '' : '≈ ') + num1(tp) + ' pts'), h('span', (rango === 7 ? 'de tu semana · ' : 'por semana en promedio · ') + usd(r.total || 0) + ' · ' + veces))
            : h('div.uso-total', h('b', '≈ ' + usd(r.total || 0)), h('span', veces + (rango === 7 ? ' en 7 días' : ' en 30 días')));
        })(),
        App.seccion('Lo que más gastó', trabajos.length ? App.caja(trabajos) : h('div.ayuda', 'Nada todavía.')),
        resto > 0 ? h('div.ayuda', 'Y ' + resto + (resto === 1 ? ' trabajo más chico.' : ' trabajos más chicos.')) : null,
        porAgente
          ? App.seccion('Por agente', cajaRango(r.agentes || {}, function (id, sub) { var a = agente(id); return App.fila({ marca: a || 'personas', titulo: a ? a.nombre : id || 'Sin agente', sub: sub }); }, rango, ps.agentes))
          : App.seccion('Por tipo de trabajo', cajaRango(r.origenes || {}, function (k, sub) { return App.fila({ titulo: ORIGEN[k] || k, sub: sub }); }, rango, ps.origenes)),
        App.seccion('Por modelo', cajaRango(r.modelos || {}, function (k, sub) { return App.fila({ titulo: NIVEL[k] || (App.modeloCorto ? App.modeloCorto(k) : k), sub: sub }); }, rango, ps.modelos)),
        h('div.ayuda', 'Cada trabajo es una charla, tarea o reunión entera: suma todas las veces que corrió en el período.'));
    }).catch(function (e) { App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* Hoja con lo que gastó esta oficina: por agente y por tipo de trabajo, en la semana o en el mes. El período se elige
     arriba (control partido, armado una vez) y lo de abajo se vuelve a pedir. */
  function desglose() {
    if (cierre) cierre.cerrar();
    var hj = App.hoja({ titulo: 'En qué gasta la oficina', ancho: 520 });
    var rango = 7, pedido = 0, cont = h('div.hoja-bloques');
    var periodo = App.elegir({ forma: 'segmento', etiqueta: 'Período', valor: rango, ancho: true,
      opciones: [{ valor: 7, titulo: 'Últimos 7 días' }, { valor: 30, titulo: 'Últimos 30 días' }],
      alCambiar: function (v) { rango = v; cargar(); } });
    App.add(hj.cuerpo, h('div.hoja-bloques', periodo, cont));
    App.add(hj.pie, App.boton.listo(hj));
    var ps = {};
    function ptsSemana(d, p) { return ptsRango(d, rango, p); }
    function cajaDe(obj, fila, pts) { return cajaRango(obj, fila, rango, pts); }
    function cargar() {
      var n = ++pedido;
      App.vaciar(cont).appendChild(App.cargando('Sumando…'));
      api.get('/api/costos?desde=' + Math.floor(Date.now() / 1000 - rango * 86400)).then(function (r) {
        if (n !== pedido) return;
        if (r.tasas) tasas = r.tasas;
        ps = r.puntos && r.puntos.semana || {};
        var tp = ptsSemana(r.total || 0, ps.total), tot = usd(r.total || 0);
        App.add(App.vaciar(cont),
          tp !== null
            ? h('div.uso-total', h('b', (tp < 0.05 ? '' : '≈ ') + (Math.abs(tp - 1) < 0.05 ? '1 punto' : num1(tp) + ' puntos')),
              h('span', rango === 7 ? 'de tu semana · ' + tot : 'de tu semana, por semana en promedio · ' + tot + ' en total'))
            : h('div.uso-total', h('b', '≈ ' + tot), h('span', 'en total')),
          App.seccion('Por agente', cajaDe(r.agentes || {}, function (id, sub) {
            var a = agente(id), nombre = a ? a.nombre : id;
            return App.fila({ marca: a || 'personas', titulo: nombre, sub: sub,
              alTocar: function () { detalle(hj, rango, { agente: id }, nombre); } });
          }, ps.agentes)),
          App.seccion('Por tipo de trabajo', cajaDe(r.origenes || {}, function (k, sub) {
            return App.fila({ titulo: ORIGEN[k] || k, sub: sub, alTocar: function () { detalle(hj, rango, { origen: k }, ORIGEN[k] || k); } });
          }, ps.origenes)),
          h('div.ayuda', tp !== null
            ? 'Es una estimación: los dólares que informa Claude por cada trabajo (a precio de API) por la tasa de tu plan (≈ ' + String(+tasas.semana.toFixed(3)).replace('.', ',') + ' puntos de la semana por dólar, o la que mediste para cada nivel en «Medir»). Cuenta solo esta oficina.'
            : 'Es lo que informa Claude por cada trabajo, a precio de API. Con un plan de suscripción es una estimación: sirve para comparar, no es lo que se descuenta de tu plan. Cuenta solo esta oficina.'));
      }).catch(function (e) { if (n === pedido) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
    }
    cargar();
  }

  /* en el celular es una hoja de acciones con la misma forma que los demás menús (la clase «menu» le pone el «Cancelar»
     aparte); en la compu, el globo de siempre pegado al chip */
  var cierre = null;
  /* `ancla`: desde dónde se abre (la fila del pie de la Bandeja o de Hoy); sin ella, el chip del dock */
  function abrir(ancla) {
    var a = ancla && ancla.nodeType ? ancla : chip;
    cierre = App.emergente(a, contenido(), App.angosto() ? 'menu.uso-pop' : 'uso-pop');
    refrescar();
  }

  /* se cambia solo el contenido (el «Cancelar» del celular queda) */
  function repintarPop() {
    var el = document.querySelector('.emergente.uso-pop');
    if (el && el.firstChild) el.replaceChild(contenido(), el.firstChild);
  }

  function refrescar(forzar) {
    return api.get('/api/uso-claude' + (forzar ? '?forzar=1' : '')).then(function (r) {
      uso = r; pintarChip(); repintarPop();
      return Promise.all(VENTANAS.filter(function (w) { return w.corto && pct(uso[w.clave]) !== null; }).map(function (w) {
        return api.get('/api/costos?desde=' + Math.floor(desdeDe(w, uso[w.clave]))).then(function (c) { gasto[w.clave] = c.total || 0; ptsOfi[w.clave] = c.puntos && c.puntos[w.clave] ? c.puntos[w.clave].total : null; if (c.tasas) tasas = c.tasas; }, function () {});
      }));
    }).then(function () { pintarChip(); repintarPop(); }).catch(function () {});
  }

  /* El chip para la barra de herramientas. Se pide de nuevo cada 2 min con la ventana visible y al volver a ella. */
  function boton() {
    if (!chip) {
      txt = h('span.uso-txt');
      mini = h('span.uso-mini');   // las dos barritas: solo se ven en el riel de la compu (dock.css)
      chip = h('button.btn.uso', { title: 'Uso de Claude', 'data-globo': 'uso', onclick: abrir }, App.icono('medidor'), txt, mini);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refrescar(); });
      window.addEventListener('focus', function () { refrescar(); });
      setInterval(function () { if (!document.hidden) refrescar(); }, CADA_MS);
    }
    pintarChip();
    refrescar();
    return chip;
  }
  /* «5 horas 32% · semana 10%» para la fila del pie (parte.js); '' sin datos */
  function resumen() {
    if (!uso) return '';
    return VENTANAS.filter(function (w) { return w.corto && pct(uso[w.clave]) !== null; })
      .map(function (w) { return w.corto + ' ' + pct(uso[w.clave]) + '%'; }).join(' · ');
  }
  App.Uso = { boton: boton, refrescar: refrescar, resumen: resumen, desglose: desglose, abrir: function (ancla) { if (chip) abrir(ancla); }, repintar: function () { pintarChip(); },
    /* para el «Más» del celular (ahí el chip no entra en la barra): con OpenCode no va */
    hay: function () { return !(App.esOpenCode && App.esOpenCode()); } };
})();
