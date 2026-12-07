/* Propuestas y reportes en la bandeja: cómo se ve lo que un agente propone hacer afuera (un evento, un mail, otra acción)
   y el reporte de la secretaría. Cada tipo de acción tiene su forma: el evento es un ticket con la fecha grande, el mail
   se ve como mail y el resto va como tabla «Clave: valor». De dónde salió la propuesta (`origen`) va citado y lo que el
   agente ya comprobó (`nota`), en una línea. El reporte de la secretaría se arma con el formato fijo que le pide la
   consigna (URGENTE, resumen y secciones «## …»); si no lo sigue, se muestra el markdown como siempre. */
window.App = window.App || {};
App.Propuestas = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  /* ---------------- datos de la acción ---------------- */
  var TEXTO_ACCION = { send_message: 'Mandar el mail', send_email: 'Mandar el mail', create_draft: 'Guardar el borrador',
    create_event: 'Crear el evento', update_event: 'Cambiar el evento', delete_event: 'Borrar el evento',
    update_values: 'Actualizar la planilla', batch_update_values: 'Actualizar la planilla', append_values: 'Agregar a la planilla' };
  function corto(herr) { return String(herr || '').replace(/^mcp__.*__/, ''); }
  function textoAprobar(ac) { return TEXTO_ACCION[corto(ac.herramienta)] || 'Aprobar y ejecutar'; }

  /* los argumentos de la acción como filas «Para: …», «Asunto: …» en vez de JSON; lo que no se conoce se muestra con su clave en palabras */
  var CLAVES = { to: 'Para', cc: 'Con copia', bcc: 'Con copia oculta', subject: 'Asunto', body: 'Mensaje', message: 'Mensaje', text: 'Mensaje',
    summary: 'Título', title: 'Título', start: 'Empieza', end: 'Termina', startTime: 'Empieza', endTime: 'Termina', when: 'Cuándo', date: 'Cuándo',
    attendees: 'Invitados', location: 'Dónde', description: 'Detalle', calendarId: 'Calendario', threadId: 'Conversación', replyTo: 'Responder a',
    name: 'Nombre', channel: 'Canal', url: 'Enlace' };
  var ORDEN = ['to', 'cc', 'bcc', 'subject', 'summary', 'title', 'start', 'startTime', 'when', 'date', 'end', 'endTime', 'location', 'attendees', 'body', 'message', 'text', 'description'];
  function claveHumana(k) {
    if (CLAVES[k]) return CLAVES[k];
    var t = String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function valorHumano(v) {
    if (v === null || v === undefined || v === '') return '';
    if (Array.isArray(v)) return v.map(valorHumano).filter(Boolean).join(', ');
    if (typeof v === 'object') { var f = v.dateTime || v.date || v.email || v.nombre || v.name; return f ? valorHumano(f) : JSON.stringify(v); }
    if (typeof v === 'boolean') return v ? 'Sí' : 'No';
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v) && !isNaN(Date.parse(v))) return App.fecha ? App.fecha(v) : v;
    return String(v);
  }
  function tabla(d, sin) {
    var ks = Object.keys(d || {}).filter(function (k) { return !sin || sin.indexOf(k) < 0; }).sort(function (a, b) {
      var i = ORDEN.indexOf(a), j = ORDEN.indexOf(b);
      return (i < 0 ? 99 : i) - (j < 0 ? 99 : j);
    });
    var filas = ks.map(function (k) {
      /* al lado de un ticket o un mail, lo que no se puede decir en palabras (recordatorios, colores…) queda en el detalle técnico */
      if (sin && d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && !(d[k].dateTime || d[k].date || d[k].email || d[k].nombre || d[k].name)) return null;
      var v = valorHumano(d[k]); if (!v) return null;
      return h('div.acc-dato', h('div.acc-clave', claveHumana(k)), h('div.acc-valor', v));
    }).filter(Boolean);
    return filas.length ? h('div.acc-datos', filas) : null;
  }

  function primero(d, ks) {
    for (var i = 0; i < ks.length; i++) { var v = d[ks[i]]; if (v !== undefined && v !== null && v !== '') return v; }
    return undefined;
  }
  /* una fecha de evento: '2026-12-04', '2026-12-04T10:00:00-03:00' o {dateTime|date}; {d, dia} con dia=true si es de todo el día */
  function fechaEvento(v) {
    if (v && typeof v === 'object') v = v.dateTime || v.date;
    if (typeof v !== 'string') return null;
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v);
    if (m) return { d: new Date(+m[1], +m[2] - 1, +m[3]), dia: true };
    var t = Date.parse(v);
    return isNaN(t) ? null : { d: new Date(t), dia: false };
  }
  function horaTxt(d) { return App.hora(d); }
  function mismoDia(a, b) { return a.toDateString() === b.toDateString(); }

  function tipo(ac) {
    var n = corto(ac.herramienta).toLowerCase(), d = ac.detalle || {};
    if (ac.planilla || (/sheet/i.test(ac.herramienta) && d.values !== undefined)) return 'planilla';
    if (/event/.test(n) || (primero(d, ['start', 'startTime']) !== undefined && /calendar|cal/.test(String(ac.herramienta).toLowerCase()))) return 'evento';
    if (/mail|message|draft/.test(n) && (d.to !== undefined || d.subject !== undefined)) return 'mail';
    return 'otro';
  }
  var ETIQUETA = { evento: ['calendario', 'Evento'], mail: ['mail', 'Mail'], planilla: ['planilla', 'Planilla'], otro: ['flecha', 'Acción'] };
  function etiqueta(t) { var e = ETIQUETA[t] || ETIQUETA.otro; return h('span.prop-tag.' + t, App.icono(e[0]), e[1]); }

  /* ---------------- formas por tipo ---------------- */
  var CLAVES_EVENTO = ['summary', 'title', 'start', 'startTime', 'when', 'date', 'end', 'endTime', 'location', 'attendees', 'description', 'calendarId', 'timeZone', 'colorId'];
  function ticket(d, sinTitulo) {
    var ini = fechaEvento(primero(d, ['start', 'startTime', 'when', 'date']));
    if (!ini) return null;
    var fin = fechaEvento(primero(d, ['end', 'endTime']));
    var cuando;
    if (ini.dia) cuando = 'Todo el día';
    else if (fin && !fin.dia && mismoDia(ini.d, fin.d)) cuando = horaTxt(ini.d) + ' a ' + horaTxt(fin.d);
    else if (fin && !fin.dia) cuando = horaTxt(ini.d) + ' hasta el ' + fin.d.toLocaleDateString('es', { weekday: 'short', day: 'numeric' }) + ', ' + horaTxt(fin.d);
    else cuando = horaTxt(ini.d);
    var titulo = valorHumano(primero(d, ['summary', 'title'])) || 'Evento sin título';
    var lugar = valorHumano(d.location), invitados = valorHumano(d.attendees);
    var linea = function (ico, txt) { return txt ? h('div.prop-linea', App.icono(ico), h('span', txt)) : null; };
    var detalle = typeof d.description === 'string' && d.description.trim() ? h('div.prop-desc', d.description.trim()) : null;
    return h('div.prop-ticket',
      h('div.prop-dia', h('span.m', ini.d.toLocaleDateString('es', { month: 'short' }).replace('.', '')), h('span.n', String(ini.d.getDate())),
        h('span.d', ini.d.toLocaleDateString('es', { weekday: 'long' }))),
      h('div.prop-info', sinTitulo === titulo ? null : h('div.prop-titulo', titulo), linea('reloj', cuando), linea('pin', lugar), linea('personas', invitados), detalle));
  }

  /* ---------------- planilla ---------------- */
  /* «'Estado'!F7:H7» → {hoja, col: 'F', fila: 7} */
  function rango(v) {
    var m = /^(?:'?([^'!]*)'?!)?\$?([A-Z]{1,3})\$?(\d+)?/i.exec(String(v || ''));
    return m ? { hoja: m[1] || '', col: m[2].toUpperCase(), fila: m[3] ? +m[3] : null } : { hoja: '', col: '', fila: null };
  }
  function letra(n) { var s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }
  function numCol(l) { var n = 0; for (var i = 0; i < l.length; i++) n = n * 26 + l.charCodeAt(i) - 64; return n - 1; }
  /* en una columna de fecha, el número de serie de Sheets (46355) se lee como fecha (29/11/2026) */
  var ES_FECHA = /fecha|actualiz|vence|vencim|d[ií]a\b|desde|hasta|cu[aá]ndo/i;
  function celda(v, titulo) {
    if (v === null || v === undefined) return '';
    var n = typeof v === 'number' ? v : /^\d{5}(\.\d+)?$/.test(String(v).trim()) ? +v : NaN;
    if (ES_FECHA.test(titulo || '') && n >= 20000 && n <= 80000) {
      var d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
      return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear();
    }
    return valorHumano(v);
  }
  function hoja(ac) {
    var d = ac.detalle || {}, p = ac.planilla || {};
    var vals = d.values;
    if (typeof vals === 'string') { try { vals = JSON.parse(vals); } catch (e) { vals = [[vals]]; } }
    if (!Array.isArray(vals) || !vals.length) return null;
    var filas = Array.isArray(vals[0]) ? vals : [vals];
    var ancho = filas.reduce(function (m, f) { return Math.max(m, f.length); }, 0);
    if (!ancho) return null;
    var r = rango(primero(d, ['range', 'rango', 'a1Notation']));
    var titulos = [];
    for (var i = 0; i < ancho; i++) titulos.push((p.columnas && p.columnas[i]) || (r.col ? 'Columna ' + letra(numCol(r.col) + i) : 'Columna ' + (i + 1)));
    var anexa = /append/.test(corto(ac.herramienta).toLowerCase());
    var donde = p.fila || (anexa ? 'fila nueva' : r.fila ? 'fila ' + r.fila + (filas.length > 1 ? ' a ' + (r.fila + filas.length - 1) : '') : '');
    var antes = filas.length === 1 && Array.isArray(p.antes) && p.antes.length ? p.antes : null;
    var nuevos = filas.map(function (f) { return titulos.map(function (t, i) { return celda(f[i], t); }); });
    var igual = function (i) { return antes && String(antes[i] == null ? '' : antes[i]).trim() === nuevos[0][i]; };
    var tabla = h('table',
      h('tr', titulos.map(function (t) { return h('th', t); })),
      antes ? h('tr.antes', titulos.map(function (t, i) { return h('td' + (igual(i) ? '.igual' : ''), igual(i) ? '' : String(antes[i] == null ? '' : antes[i])); })) : null,
      nuevos.map(function (f) { return h('tr', f.map(function (v, i) { return h('td' + (igual(i) ? '.igual' : '.nuevo'), v || '—'); })); }));
    return h('div.prop-hoja',
      h('div.prop-hoja-cab', (p.nombre || 'Planilla') + ((p.hoja || r.hoja) ? ' › ' + (p.hoja || r.hoja) : ''), donde ? h('span', ' · ' + donde) : null),
      h('div.prop-hoja-tabla', tabla),
      antes ? h('div.prop-hoja-pie', 'Tachado: lo que dice hoy la planilla.') : null);
  }

  function textoMail(d) {
    var v = primero(d, ['body', 'message', 'text', 'content', 'plainTextBody', 'htmlBody', 'html']);
    if (typeof v !== 'string') return '';
    if (/<[a-z][\s\S]*>/i.test(v)) {   // HTML: solo el texto, sin interpretar nada
      try { return (new DOMParser().parseFromString(v, 'text/html').body.textContent || '').trim(); } catch (x) { return ''; }
    }
    return v.trim();
  }
  var CLAVES_MAIL = ['to', 'cc', 'bcc', 'subject', 'body', 'message', 'text', 'content', 'plainTextBody', 'htmlBody', 'html', 'threadId', 'replyTo'];
  function mail(d) {
    var fila = function (k, v, cls) { return v ? [h('div.prop-mail-k', k), h('div' + (cls || ''), v)] : []; };
    var cuerpo = textoMail(d);
    return h('div.prop-mail',
      h('div.prop-mail-cab', fila('Para', valorHumano(d.to)), fila('Copia', valorHumano(d.cc)), fila('Copia oculta', valorHumano(d.bcc)),
        fila('Asunto', valorHumano(d.subject) || '(sin asunto)', '.prop-asunto')),
      cuerpo ? h('div.prop-mail-cuerpo', cuerpo) : h('div.prop-mail-cuerpo.vacio', 'Sin texto.'));
  }

  function origen(o) {
    if (!o || !(o.de || o.cita)) return null;
    var por = String(o.por || '').toLowerCase();
    var ico = /mail|correo|gmail/.test(por) ? 'mail' : /calend/.test(por) ? 'calendario' : 'charla';
    var quien = [o.de, o.por ? 'por ' + o.por : '', o.cuando].filter(Boolean).join(', ').replace(', por ', ' por ');
    return h('div.prop-origen' + (/whats/.test(por) ? '.wa' : ico === 'mail' ? '.mail' : ''), App.icono(ico),
      h('div', quien ? h('span', quien + (o.cita ? ': ' : '')) : null, o.cita ? h('q', o.cita) : null));
  }

  /* el cuerpo de la propuesta: la forma de su tipo, de dónde salió, lo que se comprobó y el detalle técnico al pie.
     op.compacto: es el cuerpo de una tarjeta de la charla (App.Tarjetas.accion): el evento, el mail y la planilla van sin
     borde propio y el día del evento, en un cuadradito chico (tarjetas.css, .prop.cmp) */
  function tarjeta(ac, op) {
    op = op || {};
    var d = ac.detalle || {}, t = tipo(ac), forma = null, resto = null;
    /* en la tarjeta el título ya dice qué es: si el evento se llama igual, no se repite */
    if (t === 'evento') { forma = ticket(d, op.compacto ? ac.resumen : null); resto = forma ? tabla(d, CLAVES_EVENTO) : null; }
    if (t === 'mail') { forma = mail(d); resto = tabla(d, CLAVES_MAIL); }
    if (t === 'planilla') forma = hoja(ac);
    if (!forma) { forma = tabla(d); resto = null; }
    var tiene = Object.keys(d).length > 0;
    return h('div.prop' + (op.compacto ? '.cmp' : ''),
      forma,
      resto,
      origen(ac.origen),
      ac.nota ? h('div.prop-nota', App.icono('ok'), h('span', ac.nota)) : null,
      h('details.prop-tecnico', h('summary', App.humano.herramienta(ac.herramienta) + ' · detalle técnico'),
        h('pre', tiene ? JSON.stringify(d, null, 2) : 'Sin argumentos.')));
  }

  /* ---------------- reporte de la secretaría ---------------- */
  var SECCIONES = { 'para hacer': 'hacer', 'para saber': 'saber', seguimiento: 'seguimiento', agenda: 'agenda', 'mañana': 'agenda' };
  function sinMarcas(s) { return String(s).replace(/^\s*[-*•]\s+/, '').trim(); }

  /* el texto con el formato de la consigna → {urgente, resumen, secciones:[{nombre, clave, items}]}; null si no lo sigue */
  function claveSeccion(nombre) {
    var n = nombre.toLowerCase(), k;
    if (SECCIONES[n]) return SECCIONES[n];
    for (k in SECCIONES) if (n.indexOf(k + ' ') === 0) return SECCIONES[k];   // «Agenda próximas 48 h»
    return '';
  }
  function parsear(texto) {
    var lineas = String(texto || '').replace(/\r/g, '').split('\n');
    var r = { urgente: [], resumen: [], secciones: [], cierre: [] }, actual = null, hay = false;
    lineas.forEach(function (l) {
      var t = l.trim();
      var m = /^#{2,3}\s+(.+?)\s*:?$/.exec(t);
      /* también «**Agenda próximas 48 h** (nada nuevo):» en una línea sola, si es una sección conocida */
      var b = !m && /^\*\*([^*]+?):?\*\*\s*(?:\(([^)]*)\))?\s*:?\s*$/.exec(t);
      if (b && !claveSeccion(b[1].trim())) b = null;
      if (m || b) {
        hay = true;
        var nombre = (m ? m[1] : b[1]).replace(/\*\*/g, '').replace(/:$/, '').trim();
        actual = { nombre: nombre, clave: claveSeccion(nombre), items: [], nota: b && b[2] ? b[2].trim() : '' };
        r.secciones.push(actual);
        return;
      }
      if (t === '') return;
      var u = /^\**URGENTE\**\s*:\s*\**\s*(.+?)\**$/i.exec(t);
      if (u && !actual) { r.urgente.push(u[1]); return; }
      if (!actual) { r.resumen.push(t); return; }
      if (/^\s*[-*•]\s+/.test(l)) { actual.items.push(sinMarcas(l)); actual.lista = true; }
      /* una línea suelta después de una lista («No propuse nada.»): es un cierre, no parte del último punto */
      else if (actual.lista && l === l.trimStart()) r.cierre.push(t);
      else if (actual.items.length) actual.items[actual.items.length - 1] += ' ' + t;
      else actual.items.push(t);
    });
    if (!hay || !r.secciones.some(function (s) { return s.clave; })) return null;
    r.secciones = r.secciones.filter(function (s) { return s.items.length; });
    return r;
  }

  /* «**Juli** · WhatsApp · 16:20 — pregunta si…» → {quien, fuente, hora, que} */
  function itemSaber(s) {
    var m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(s);
    if (!m) return null;
    var resto = m[2], que = '', cab = resto;
    var corte = resto.search(/\s[—–-]\s/);
    if (corte >= 0) { cab = resto.slice(0, corte); que = resto.slice(corte + 3).trim(); }
    else if (/^\s*:/.test(resto)) { cab = ''; que = resto.replace(/^\s*:\s*/, ''); }
    var partes = cab.split('·').map(function (x) { return x.trim(); }).filter(Boolean);
    var hora = '', fuente = '';
    partes.forEach(function (p) { if (/^\d{1,2}[:.]\d{2}$/.test(p)) hora = App.hora(p.replace('.', ':')); else if (/^(hoy|ayer)\b/i.test(p)) hora = p; else if (!fuente) fuente = p; });
    return { quien: m[1].trim(), fuente: fuente, hora: hora, que: que };
  }
  /* «… — desde 21/11» o «… — 6 días» → [texto, cuánto] */
  function partirFinal(s) {
    var i = s.search(/\s[—–]\s[^—–]*$/);
    return i < 0 ? [s, ''] : [s.slice(0, i).trim(), s.slice(i + 3).trim()];
  }
  function claseFuente(f) {
    f = String(f || '').toLowerCase();
    return /whats/.test(f) ? 'wa' : /mail|correo|gmail/.test(f) ? 'mail' : /calend|agenda/.test(f) ? 'cal' : '';
  }
  function inicial(s) { var c = String(s || '?').replace(/[^\p{L}\p{N}]/gu, '').charAt(0); return (c || '?').toUpperCase(); }
  function md(s) { return App.htmlSeguro(h('span.prop-md'), App.markdown(s).replace(/^<p>|<\/p>\s*$/g, '')); }

  function seccion(titulo, cuerpo, nota) { return h('div.rep-sec', h('h3', titulo), nota ? h('div.rep-sec-nota', nota) : null, cuerpo); }
  function seccionDe(s, cuerpo) { return seccion(s.nombre, cuerpo, s.nota); }

  /* ---------------- «Para hacer» y la memoria de la secretaría ----------------
     La secretaría deja cada pendiente como tema de su memoria y en el reporte termina la línea con «(tema: <slug>)».
     Desde acá se ve si lo sigue y se le contesta: «Ya lo hice» (resuelto), «No hace falta» (descartado), anotarlo si no
     lo tenía, o dárselo a un agente. op.temas: los temas de su memoria; op.alCambiar(): volver a leerlos y repintar. */
  function partirTema(s) {
    var m = /\s*\(tema:\s*([a-z0-9-]+)\)\s*\.?\s*$/i.exec(s);
    return m ? { texto: s.slice(0, m.index).trim(), slug: m[1].toLowerCase() } : { texto: s, slug: '' };
  }
  function plano(s) { return String(s || '').replace(/[*_`]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim(); }
  function plegar(s) { return plano(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  /* el título de un tema anotado desde acá: la primera oración, hasta 80 caracteres sin cortar palabras */
  function tituloDe(s) {
    var t = plano(s), i = t.search(/[.;:]\s/);
    if (i > 0) t = t.slice(0, i);
    t = t.replace(/[.;:]+$/, '');
    if (t.length > 80) { t = t.slice(0, 80); var j = t.lastIndexOf(' '); t = (j > 40 ? t.slice(0, j) : t.slice(0, 79)).replace(/[,\s]+$/, ''); }
    return t;
  }
  function temaDe(p, temas) {
    temas = temas || [];
    var porSlug = p.slug && temas.filter(function (t) { return t.slug === p.slug; })[0];
    if (porSlug) return porSlug;
    var tit = plegar(tituloDe(p.texto));
    return temas.filter(function (t) { return plegar(t.titulo) === tit; })[0] || null;
  }
  function cambiarTema(p, t, cambio, op, aviso) {
    var cuerpo = t ? { slug: t.slug } : { titulo: tituloDe(p.texto), proximo: plano(p.texto).slice(0, 600) };
    Object.keys(cambio).forEach(function (k) { cuerpo[k] = cambio[k]; });
    return App.api.post('/api/secretaria/memoria/tema', cuerpo).then(function () {
      if (aviso) App.aviso(aviso);
      if (op.alCambiar) op.alCambiar();
    }).catch(App.fallo);
  }
  /* «Contestar» de un «Para hacer»: lo que escribís le llega a la secretaría en su chat, con el ítem citado, y ella actualiza
     el tema (sigue abierto con el dato nuevo, cambia la fecha o lo da por hecho). En la fila no queda conversación: mientras
     responde, «Esperando»; después, el estado que ella le dejó y una línea para ver la charla. Por texto del ítem, mientras
     la app esté abierta (sobrevive a repintar el reporte). */
  var contestados = {};
  function claveHacer(p) { return plegar(p.texto).slice(0, 200); }
  function mensajeContestar(p, t, texto) {
    return 'Te contesto sobre este pendiente de tu reporte' + (t ? ' (tema: ' + t.slug + ')' : '') + ':\n> ' + plano(p.texto) + '\n\n' + texto +
      '\n\n(Actualizá el tema según lo que te digo: si ya está hecho, resuelto; si cambia la fecha o hay un dato nuevo, anotalo y sigue abierto.)';
  }
  /* el campo de «Contestar» en `pie`: se abre solo para mandar; `mandar(texto)` y `cerrar()` (cancelar) */
  function campoContestar(pie, nombre, nota, mandar, cerrar) {
    var txt = h('textarea.campo', { rows: 1, placeholder: 'Contestale a ' + nombre + '…', maxlength: 4000 });
    var enviar = h('button.btn.chico.primario.icono', { title: 'Mandar', disabled: true }, App.icono('enviar'));
    var cancelar = h('button.btn.chico.fantasma', { onclick: cerrar }, 'Cancelar');
    txt.addEventListener('input', function () { txt.style.height = 'auto'; txt.style.height = Math.min(txt.scrollHeight, 160) + 'px'; enviar.disabled = !txt.value.trim(); });
    txt.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !App.movil) { ev.preventDefault(); enviar.click(); } if (ev.key === 'Escape') cerrar(); });
    enviar.onclick = function () { var v = txt.value.trim(); if (v) { enviar.disabled = true; mandar(v); } };
    App.add(App.vaciar(pie), h('div.rep-contestar', txt, enviar), h('div.rep-contestar-pie', h('span', nota), cancelar));
    txt.focus();
  }

  /* «<secretaría> te pregunta»: lo que dejó con la herramienta preguntar en la corrida del reporte (delegar.ts). Se
     contesta acá, tocando una opción o escribiendo, y la respuesta va a la conversación del reporte, donde ella sigue.
     Como «Contestar»: en la tarjeta no queda conversación, solo «Esperando» y después «Respondida». */
  var respondidas = {};
  function tarjetaPregunta(t, op) {
    var a = App.agente && App.agente(t.agente), quien = a ? a.nombre : 'La secretaría';
    var r = respondidas[t.id], abierta = t.estado === 'abierta' && !r;
    var pie = h('div');
    var mandar = function (texto) {
      var x = respondidas[t.id] = { esperando: true };
      x.sid = App.Agente.mandar(t.agente, texto, function () { x.esperando = false; if (op.alCambiar) op.alCambiar(); }, t.session);
      if (op.alCambiar) op.alCambiar();
    };
    var ops = (t.opciones || []).map(function (o, i) {
      return h('button.tj-opcion' + (t.elegida === i ? '.sel' : ''), { disabled: !abierta, onclick: function (ev) {
        ev.currentTarget.disabled = true;
        App.api.post('/api/charlas/tarjetas/' + t.id, { accion: 'responder', opcion: i }).then(function (res) {
          t.elegida = i; mandar(res.mensaje || ('Elijo: ' + o.texto));
        }).catch(App.fallo);
      } }, h('b', o.texto), o.detalle ? h('small', o.detalle) : null);
    });
    function botones() {
      var ver = h('button.rep-link', { onclick: function () { App.Agente.abrirSesion(t.agente, t.session); } }, 'Ver en el chat');
      App.add(App.vaciar(pie),
        r ? h('div.rep-contestado', 'Le contestaste · ', ver) : !abierta ? h('div.rep-contestado', ver) : null,
        abierta ? h('div.rep-prop-acc', h('button.btn.chico' + (ops.length ? '' : '.primario'), { onclick: function () {
          campoContestar(pie, quien, 'Le llega a ' + quien + ' en la conversación del reporte', mandar, botones);
        } }, ops.length ? 'Contestar con tus palabras' : 'Contestar')) : null);
    }
    botones();
    var estado = r && r.esperando ? h('span.insignia.aviso', App.icono('reloj'), 'Esperando') : abierta ? 'te_espera' : t.estado === 'vencida' ? 'Sin respuesta' : 'Respondida';
    return App.Tarjetas.caja({ clase: 'preg' + (abierta ? '' : '.apagada'), icono: 'bombilla', titulo: quien + ' te pregunta', estado: estado,
      cuerpo: [h('div.tj-tit.renglones', t.texto), ops.length ? h('div.tj-opciones', ops) : null, pie] });
  }

  function filaHacer(it, op) {
    var c = controlesHacer(it, op);
    var fila = h('div.rep-prop.hacer' + (c.cerrado ? '.cerrado' : '') + (c.estado ? (c.estado.classList.contains('insignia') ? '.con-insignia' : '.con-reloj') : ''));
    var pie = h('div');
    /* los botones van abajo del texto: al costado lo dejaban en una columna angosta en el celular */
    function botones() {
      var acc = c.principal || c.contestar || c.menuFila ? h('div.rep-prop-acc', c.principal, c.contestar, c.menuFila) : null;
      App.add(App.vaciar(pie), c.contestado, acc);
    }
    if (c.contestar) c.contestar.onclick = function () {
      campoContestar(pie, c.sec.nombre, 'Le llega a ' + c.sec.nombre + ' con este pendiente citado', c.mandar, botones);
    };
    botones();
    App.add(fila, App.icono(c.cerrado ? 'ok' : 'parte'), h('div.min', md(c.texto), pie), c.estado ? h('div.rep-prop-estado', c.estado) : null);
    return fila;
  }
  /* lo urgente: una tarjeta (App.Tarjetas.caja) con el mismo seguimiento que un «Para hacer»: «No hace falta» a la izquierda
     sin relleno, «Ya lo hice» a la derecha relleno, y lo demás (anotarlo, dárselo a un agente, ver el tema) en «⋯». El
     estado (en seguimiento, hecho) va arriba a la derecha y no se repite abajo */
  function filaUrgente(it, op) {
    var c = controlesHacer(it, op);
    var bs = [c.menu, c.no, c.principal].filter(Boolean);
    return App.Tarjetas.caja({ clase: 'urg' + (c.cerrado ? '.apagada' : ''), icono: c.cerrado ? 'ok' : 'alerta', titulo: 'Urgente',
      estado: c.estado, cuerpo: [md(c.texto)], botones: bs });
  }
  function controlesHacer(it, op) {
    var p = partirTema(it), t = temaDe(p, op.temas);
    var cerrado = t && (t.estado === 'resuelto' || t.estado === 'descartado');
    var mas = [];
    var estado = null, principal = null, no = null;
    var verTema = t && op.verTema ? function () { op.verTema(t.slug, t.titulo); } : null;
    var sec = App.secretaria && App.secretaria(), clave = claveHacer(p), resp = contestados[clave];
    var contestar = null, contestado = null, mandar = null;
    if (resp) contestado = h('div.rep-contestado', 'Le contestaste',
      ' · ', h('button.rep-link', { onclick: function () { App.Agente.abrirSesion(resp.agente, resp.sid); } }, 'Ver en el chat'));
    if (!cerrado && sec && App.Agente && App.Agente.mandar) {
      contestar = h('button.btn.chico', 'Contestar');
      mandar = function (texto) {
        var r = contestados[clave] = { agente: sec.id, esperando: true };
        r.sid = App.Agente.mandar(sec.id, mensajeContestar(p, t, texto), function () {
          r.esperando = false;
          if (op.alCambiar) op.alCambiar();   // vuelve a leer los temas: el estado que le dejó
        }, op.sid && op.agente === sec.id ? op.sid : null);   // en la conversación del reporte: ella tiene todo el contexto
        if (op.alCambiar) op.alCambiar(); else App.aviso('Le llegó a ' + sec.nombre + '.');
      };
    }
    if (cerrado) {
      estado = t.estado === 'resuelto' ? App.estado('listo', { texto: 'Hecho' }) : App.estado('descartada', { texto: 'No hacía falta' });
      mas.push({ texto: 'Volver a abrir', icono: 'recargar', accion: function () { cambiarTema(p, t, { estado: 'abierto', nota: 'Lo volvió a abrir desde el reporte' }, op, 'Vuelve a estar en seguimiento.'); } });
      if (verTema) mas.push({ texto: 'Ver el tema', icono: 'libro', accion: verTema });
    } else if (op.temas) {
      /* el estado arriba a la derecha: «En seguimiento» solo con el reloj (abre el tema); «Esperando», con su palabra */
      var espera = (resp && resp.esperando) || (t && t.estado === 'esperando');
      if (espera) estado = h('button.insignia.aviso' + (verTema ? '.insignia-link' : ''), { title: resp && resp.esperando ? 'Le contestaste: lo está viendo' : 'Esperando una respuesta', onclick: verTema }, App.icono('reloj'), 'Esperando');
      else if (t) estado = h('button.btn.fantasma.icono.chico.rep-seguimiento', { title: 'En seguimiento: la secretaría lo sigue en su memoria (ver el tema)', 'aria-label': 'En seguimiento', onclick: verTema }, App.icono('reloj'));
      principal = h('button.btn.chico.primario', { onclick: function (ev) {
        ev.currentTarget.disabled = true;
        cambiarTema(p, t, { estado: 'resuelto', nota: 'Lo marcó hecho desde el reporte' }, op, 'Listo: la secretaría lo da por resuelto.');
      } }, 'Ya lo hice');
      var noHace = function () { cambiarTema(p, t, { estado: 'descartado', nota: 'Dijo que no hace falta (desde el reporte)' }, op, 'La secretaría lo deja de seguir.'); };
      /* en la tarjeta de lo urgente va a la vista (rechazar, sin relleno); en la fila de «Para hacer», en «⋯» */
      no = h('button.btn.chico.fantasma', { onclick: function (ev) { ev.currentTarget.disabled = true; noHace(); } }, 'No hace falta');
      mas.push({ texto: 'No hace falta', icono: 'cerrar', soloFila: true, accion: noHace });
      if (!t) mas.push({ texto: 'Anotar en seguimiento', icono: 'reloj', nota: 'Para que la secretaría lo siga', accion: function () { cambiarTema(p, null, { estado: 'abierto', nota: 'Lo anotó desde el reporte' }, op, 'La secretaría lo va a seguir.'); } });
      else if (verTema) mas.push({ texto: 'Ver el tema', icono: 'libro', accion: verTema });
    }
    var ags = (App.E && App.E.oficina && App.E.oficina.agentes) || [];
    if (!cerrado && ags.length && App.Agente && App.Agente.nuevaTarea) {
      mas.push({ titulo: 'Dárselo a un agente' });
      ags.forEach(function (a) {
        mas.push({ retrato: a, texto: a.nombre, accion: function () {
          App.Agente.nuevaTarea(a.id, { nombre: tituloDe(p.texto), consigna: 'Pendiente del reporte de la secretaría: ' + plano(p.texto), unica: true }, function () {
            if (op.temas) cambiarTema(p, t, { estado: 'esperando', nota: 'Se lo dio a ' + a.nombre + ' como tarea' }, op);
          });
        } });
      });
    }
    var masDe = function (conNo) { return mas.filter(function (x) { return conNo || !x.soloFila; }); };
    var menuDe = function (conNo) { return masDe(conNo).length ? App.botonMas(function () { return masDe(conNo); }, { clase: 'chico' }) : null; };
    return { texto: p.texto, cerrado: cerrado, estado: estado, principal: principal, no: no, menu: menuDe(false), menuFila: menuDe(true),
      contestar: contestar, contestado: contestado, mandar: mandar, sec: sec };
  }

  /* el reporte armado; null si el texto no sigue el formato (se muestra el markdown de siempre) */
  function reporte(texto, acciones, op) {
    var r = parsear(texto);
    if (!r) return null;
    op = op || {};
    var caja = h('div.rep');
    r.urgente.forEach(function (u) { caja.appendChild(filaUrgente(u, op)); });
    if (r.resumen.length) caja.appendChild(h('div.rep-resumen', md(r.resumen.join(' '))));
    (op.preguntas || []).forEach(function (t) { caja.appendChild(tarjetaPregunta(t, op)); });

    var porClave = {};
    r.secciones.forEach(function (s) { if (s.clave) porClave[s.clave] = s; });
    var cuenta = { wa: 0, mail: 0 };
    (porClave.saber ? porClave.saber.items : []).forEach(function (it) { var x = itemSaber(it); var c = x && claseFuente(x.fuente); if (c === 'wa' || c === 'mail') cuenta[c]++; });
    var chips = [];
    if (cuenta.wa) chips.push(h('span.prop-tag.wa', App.icono('charla'), 'WhatsApp · ' + cuenta.wa));
    if (cuenta.mail) chips.push(h('span.prop-tag.mail', App.icono('mail'), 'Mails · ' + cuenta.mail));
    if (porClave.agenda) chips.push(h('span.prop-tag.evento', App.icono('calendario'), 'Agenda · ' + porClave.agenda.items.length));
    if (chips.length) caja.appendChild(h('div.rep-chips', chips));

    /* para hacer: lo que propuso (con su estado y un «Ver») y lo que contó sin poder proponer */
    var acs = (acciones || []).filter(function (a) { return a.estado !== 'descartada'; });
    var hacer = (porClave.hacer ? porClave.hacer.items : []);
    if (acs.length || hacer.length) {
      var filas = acs.map(function (a) {
        var t = tipo(a), d = a.detalle || {}, sub = '';
        if (t === 'evento') { var f = fechaEvento(primero(d, ['start', 'startTime'])); if (f) sub = f.d.toLocaleDateString('es', { weekday: 'short', day: 'numeric' }) + (f.dia ? '' : ', ' + horaTxt(f.d)) + (d.location ? ' · ' + valorHumano(d.location) : ''); }
        if (t === 'mail') sub = 'Para ' + valorHumano(d.to);
        var estado = a.estado === 'hecha' || a.estado === 'error' || a.estado === 'ejecutando' ? App.estado(a.estado) : null;
        return h('div.rep-prop.' + t, App.icono(ETIQUETA[t][0]),
          h('div.min', h('b', a.resumen), sub ? h('div.sub', sub) : null),
          estado || (a.entrega && op.ver ? h('button.btn.chico', { onclick: function () { op.ver(a.entrega); } }, 'Ver') : null));
      });
      hacer.forEach(function (it) { filas.push(filaHacer(it, op)); });
      caja.appendChild(seccion('Para hacer', h('div.rep-lista', filas)));
    }

    r.secciones.forEach(function (s) {
      if (s.clave === 'hacer') return;
      if (s.clave === 'saber') {
        caja.appendChild(seccionDe(s, h('div.rep-lista', s.items.map(function (it) {
          var x = itemSaber(it);
          if (!x) return h('div.rep-item', h('span.rep-punto'), h('div.min', md(it)), h('span'));
          return h('div.rep-item', h('span.rep-ini.' + (claseFuente(x.fuente) || 'otro'), { title: x.fuente || '' }, inicial(x.quien)),
            h('div.min', h('div.q', x.quien), x.que ? h('div.que', md(x.que)) : null), h('span.cu', x.hora));
        }))));
      } else if (s.clave === 'seguimiento') {
        caja.appendChild(seccionDe(s, h('div.rep-lista', s.items.map(function (it) {
          var p = partirFinal(it);
          return h('div.rep-seg', h('div.min', md(p[0])), p[1] ? h('span.cu.aviso', p[1]) : null);
        }))));
      } else if (s.clave === 'agenda') {
        caja.appendChild(seccionDe(s, h('div.rep-agenda', s.items.map(function (it) {
          /* «vie 09:30 — evento» o «Vie 27, 06:30: evento» */
          var p = /^(.+?)\s[—–]\s(.+)$/.exec(it) || /^(.*?\d{1,2}:\d{2}[^:]*?):\s+(.+)$/.exec(it) || /^(.+?)\s-\s(.+)$/.exec(it);
          // la secretaría escribe las horas en HH:MM de 24 h: acá van en el formato de Ajustes › Fecha y hora
          var etq = p ? p[1].replace(/\*\*/g, '').replace(/\b(\d{1,2}):(\d{2})\b(?!\s*[ap]\.?\s?m)/gi, function (x) { return App.hora(x); }) : '';
          return p ? [h('div.h', etq), h('div.e', md(p[2]))] : [h('div.h'), h('div.e', md(it))];
        }))));
      } else {
        caja.appendChild(seccionDe(s, App.htmlSeguro(h('div.md-doc'), App.markdown(s.items.map(function (x) { return '- ' + x; }).join('\n')))));
      }
    });
    r.cierre.forEach(function (c) { caja.appendChild(h('div.prop-nota.rep-cierre', App.icono('ok'), md(c))); });
    return caja;
  }

  /* «Reporte del jueves 27» */
  function tituloReporte(iso) {
    var d = new Date(iso); if (isNaN(d)) return 'Reporte de la secretaría';
    var hoy = new Date(), ayer = new Date(Date.now() - 86400000);
    if (mismoDia(d, hoy)) return 'Lo de hoy, ' + d.toLocaleDateString('es', { weekday: 'long', day: 'numeric' });
    if (mismoDia(d, ayer)) return 'Lo de ayer, ' + d.toLocaleDateString('es', { weekday: 'long', day: 'numeric' });
    return 'Reporte del ' + d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  /* ---------------- importación a la memoria de la secretaría ---------------- */
  /* el texto que arma el backend (textoEntrega en secretaria-importar.ts) → {lead, nota, cifras, errores, salteados, revisar}; null si no es ese */
  function parsearImportacion(texto) {
    var lineas = String(texto || '').replace(/\r/g, '').split('\n');
    var r = { lead: '', carpeta: '', nota: '', cifras: {}, errores: [], salteados: [], revisar: [] }, modo = '';
    lineas.forEach(function (l) {
      var t = l.trim(); if (!t) return;
      var m;
      if (!r.lead) {
        m = /^(.*?las notas de «(.+?)» a mi memoria\.)\s*(.*)$/.exec(t);
        if (!m) return;
        r.lead = m[1]; r.carpeta = m[2]; r.nota = m[3]; return;
      }
      if ((m = /^- Archivos: (\d+)[^;]*; se importaron (\d+)/.exec(t))) { r.cifras.archivos = +m[1]; return; }
      if ((m = /^- Temas en seguimiento: (\d+) cread\w+ y (\d+) actualizad/.exec(t))) { r.cifras.temasNuevos = +m[1]; r.cifras.temasAct = +m[2]; return; }
      if ((m = /^- Fichas: (\d+) cread\w+ y (\d+) actualizad/.exec(t))) { r.cifras.fichasNuevas = +m[1]; r.cifras.fichasAct = +m[2]; return; }
      if ((m = /^- Días del diario con anotaciones: (\d+)/.exec(t))) { r.cifras.dias = +m[1]; return; }
      if (/^Tandas que no se pudieron hacer/.test(t)) { modo = 'errores'; return; }
      if (/^No se importaron/.test(t)) { modo = 'salteados'; return; }
      if (/^Entre ellos, los que podrías querer revisar/.test(t)) { modo = 'revisar'; return; }
      if (/^Lo importado está en/.test(t)) { modo = ''; return; }
      if (/^- /.test(t) && modo) r[modo].push(t.slice(2));
    });
    return r.lead && r.cifras.archivos !== undefined ? r : null;
  }

  function cifra(n, txt, sub) { return h('div.imp-cifra', h('b', (n || 0).toLocaleString('es-AR')), h('span', txt), sub ? h('small', sub) : null); }

  /* op.importacion: {detalle:{temasNuevos,…}} de la API; op.memoria: {temas, fichas}; op.ver(clase, slug, titulo); op.abrirMemoria() */
  function importacion(texto, op) {
    var r = parsearImportacion(texto);
    if (!r) return null;
    op = op || {};
    var c = r.cifras, caja = h('div.rep');
    caja.appendChild(h('div.rep-resumen', r.lead.replace(/ a mi memoria\.$/, ' a la memoria.')));
    if (r.nota) caja.appendChild(h('div.prop-nota', App.icono('ok'), h('span', r.nota)));
    caja.appendChild(h('div.imp-cifras',
      cifra(c.archivos, c.archivos === 1 ? 'archivo leído' : 'archivos leídos'),
      cifra(c.temasNuevos, c.temasNuevos === 1 ? 'tema nuevo' : 'temas nuevos', c.temasAct ? '+ ' + c.temasAct + ' actualizados' : ''),
      cifra(c.fichasNuevas, c.fichasNuevas === 1 ? 'ficha nueva' : 'fichas nuevas', c.fichasAct ? '+ ' + c.fichasAct + ' actualizadas' : ''),
      cifra(c.dias, c.dias === 1 ? 'día del diario' : 'días del diario')));
    if (r.errores.length) caja.appendChild(App.avisoCaja('error', [h('div', r.errores.length === 1 ? 'Una tanda no se pudo hacer: sus archivos quedan para «Volver a importar».' : r.errores.length + ' tandas no se pudieron hacer: sus archivos quedan para «Volver a importar».'),
      h('div', r.errores.join(' · '))]));

    /* lo que conviene revisar: los temas y las fichas que dejó, cada uno se abre desde acá */
    var d = (op.importacion && op.importacion.detalle) || null;
    var temas = d ? d.temasNuevos.map(function (x) { return [x, true]; }).concat(d.temasActualizados.map(function (x) { return [x, false]; })) : [];
    var fichas = d ? d.fichasNuevas.concat(d.fichasActualizadas) : [];
    var abrir = op.abrirMemoria ? h('button.btn.chico', { onclick: op.abrirMemoria }, 'Abrir la memoria') : null;
    if (temas.length) {
      var porSlug = {};
      ((op.memoria && op.memoria.temas) || []).forEach(function (t) { porSlug[t.slug] = t; });
      var ESTADO = { abierto: 'Abierto', esperando: 'Esperando', resuelto: 'Resuelto', descartado: 'Descartado' };
      var filas = temas.map(function (x) {
        var t = porSlug[x[0]];
        if (!t) return null;   // lo borraste o lo renombraste después
        var sub = [ESTADO[t.estado] || t.estado, t.fecha ? 'para el ' + t.fecha.replace(/^(\d{4})-(\d\d)-(\d\d).*/, '$3/$2') : '', x[1] ? '' : 'ya estaba'].filter(Boolean).join(' · ');
        return h('div.rep-prop', App.icono('parte'), h('div.min', h('b', t.titulo), h('div.sub', sub)),
          op.ver ? h('button.btn.chico', { onclick: function () { op.ver('temas', t.slug, t.titulo); } }, 'Ver') : null);
      }).filter(Boolean);
      if (filas.length) caja.appendChild(h('div.rep-sec', h('h3', 'Temas para revisar'), h('div.rep-lista', filas)));
    }
    if (fichas.length) {
      var porFicha = {};
      ((op.memoria && op.memoria.fichas) || []).forEach(function (f) { porFicha[f.slug] = f; });
      var chips = fichas.map(function (slug) {
        var f = porFicha[slug]; if (!f) return null;
        return h('button.imp-ficha', { title: 'Ver la ficha', onclick: function () { if (op.ver) op.ver('fichas', f.slug, f.nombre); } }, h('span.rep-ini.otro', inicial(f.nombre)), f.nombre);
      }).filter(Boolean);
      if (chips.length) caja.appendChild(h('div.rep-sec', h('h3', 'Personas y cosas'), h('div.imp-fichas', chips)));
    }
    if (r.salteados.length) {
      caja.appendChild(h('div.rep-sec', h('h3', 'Lo que no se importó'),
        h('div.rep-chips', r.salteados.map(function (x) { var m = /^(.*): (\d+)$/.exec(x); return h('span.insignia', m ? m[1] + ' · ' + m[2] : x); })),
        r.revisar.length ? h('div.rep-lista', r.revisar.map(function (x) { return h('div.rep-seg', h('div.min', x)); })) : null));
    }
    caja.appendChild(h('div.imp-pie', h('span', 'Todo lo importado lleva el origen «Importado · …». Revisalo y corregí lo que haga falta.'), abrir));
    return caja;
  }

  return { tipo: tipo, etiqueta: etiqueta, tarjeta: tarjeta, tabla: tabla, textoAprobar: textoAprobar, reporte: reporte,
    tituloReporte: tituloReporte, importacion: importacion, parsearImportacion: parsearImportacion };
})();
