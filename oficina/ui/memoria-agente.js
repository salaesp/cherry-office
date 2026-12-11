/* Memoria de un agente: la pestaña «Memoria» de su ficha (bocetos: seguimiento y memoria igual para todos). Dos partes:
   - «En seguimiento»: los asuntos con algo pendiente (abiertos y esperando), con su estado como insignia y lo trabado
     primero; lo cerrado (resuelto y descartado), plegado en «Ya cerrado».
   - «Lo que sabe»: personas y cosas, sus notas, lo que respondió a sus colegas y, en la secretaría, sus días. Solo memoria.
   Un asunto abierto se cierra con ✓ (hecho) o ✕ (descartar), en la fila o en su detalle: queda en su historia a nombre
   de la persona. Corregir otra cosa se le dice en la charla. En «⋯», borrar (y, en la secretaría, compartir).
   Lo mismo para todos; cambia de dónde sale: un agente, de su seguimiento (/api/agentes/<id>/seguimiento, en la carpeta de
   la oficina); la secretaría, de su memoria privada (/api/secretaria/memoria, fuera de la oficina). En pantalla, lo que se
   sigue es un «asunto», para no confundirlo con los temas de la memoria de la oficina (Archivos › Memoria). */
(function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var ESTADOS = { abierto: 'Abierto', esperando: 'Esperando', resuelto: 'Resuelto', descartado: 'Descartado' };

  /* «2026-12-04 10:00» -> «4 dic, 10:00» (con el año si no es este) */
  function fecha(f) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?$/.exec(f || '');
    if (!m) return f || '';
    return Number(m[3]) + ' ' + MESES[Number(m[2]) - 1] + (Number(m[1]) !== new Date().getFullYear() ? ' ' + m[1] : '') + (m[4] ? ', ' + m[4] : '');
  }
  function hace(n) { return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : 'hace ' + n + ' días'; }
  function hoy() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function abierto(t) { return t.estado === 'abierto' || t.estado === 'esperando'; }
  function esSecretaria(a) { var s = App.secretaria && App.secretaria(); return !!(s && s.id === a.id); }

  /* de dónde sale la memoria de cada uno */
  function fuente(a) {
    if (esSecretaria(a)) {
      var bs = '/api/secretaria/memoria';
      return { privada: true,
        lista: function () { return api().get(bs); },
        leer: function (ruta) { return api().get(bs + '/archivo', { ruta: ruta }); },
        borrar: function (ruta) { return api().del(bs + '/archivo?ruta=' + encodeURIComponent(ruta)); },
        estado: function (slug, e) { return api().post(bs + '/tema', { slug: slug, estado: e }); },
        textoBorrar: 'Se borra de la memoria de ' + a.nombre + '. No se puede deshacer.' };
    }
    var ba = '/api/agentes/' + encodeURIComponent(a.id) + '/seguimiento';
    return { privada: false,
      lista: function () { return api().get(ba); },
      leer: function (ruta) { return api().get(ba + '/archivo', { ruta: ruta }); },
      borrar: function (ruta) { return api().del(ba + '/archivo?ruta=' + encodeURIComponent(ruta)); },
      estado: function (slug, e) { return api().post(ba + '/tema', { slug: slug, estado: e }); },
      textoBorrar: 'Se borra de la memoria de ' + a.nombre + '. No se puede deshacer.' };
  }

  /* los compromisos (docs/plan-proactiva.md, etapa 2; issue #73, opción A): la secretaría los guarda como asuntos comunes,
     con el próximo paso empezando con «Le debe:» (lo que prometió la persona) o «Le deben:» (lo que espera de otro). En
     pantalla ese comienzo pasa a ser una insignia, «Le debés» (ámbar: te espera) o «Te deben» (azul), y el texto va sin él.
     compromiso(t) → {tipo: 'debe' | 'deben', texto} o null (solo los abiertos) */
  function compromiso(t) {
    var m = t && abierto(t) && /^\s*le\s+deb(en|e)\s*:\s*/i.exec(t.proximo || '');
    if (!m) return null;
    var resto = t.proximo.slice(m[0].length).trim();
    return { tipo: m[1].toLowerCase() === 'en' ? 'deben' : 'debe', texto: resto ? resto.charAt(0).toUpperCase() + resto.slice(1) : '' };
  }
  function insigniaCompromiso(c) {
    return c.tipo === 'debe' ? h('span.insignia.aviso', 'Le debés') : h('span.insignia.info', 'Te deben');
  }
  /* «para el 12 dic» (lo que debe) / «desde el 9 dic» (lo que le deben: la fecha es cuando lo pidió) */
  function cuandoCompromiso(c, f) { return f ? (c.tipo === 'debe' ? 'para el ' : 'desde el ') + fecha(f) : ''; }

  /* el estado de un asunto como insignia: lo trabado en ámbar (te espera), salvo con `calmo` (donde ya avisa la Bandeja);
     un compromiso, con la suya */
  function insignia(t, calmo) {
    if (t.trabado && !calmo) return App.estado('te_espera', { texto: t.fecha && t.fecha.slice(0, 10) < hoy() ? 'Fecha pasada' : 'Sin movimiento' });
    if (t.estado === 'resuelto') return App.estado('listo', { texto: 'Resuelto' });
    var c = compromiso(t);
    if (c) return insigniaCompromiso(c);
    return App.estado(ESTADOS[t.estado] || t.estado);
  }
  /* una sola línea bajo el título: lo próximo (o la fecha), con quién y cuándo se movió. Un compromiso: qué y para cuándo */
  function linea(t) {
    var p = [], c = compromiso(t);
    if (c) { if (c.texto) p.push(c.texto); if (t.fecha) p.push(cuandoCompromiso(c, t.fecha)); }
    else if (t.proximo) p.push('Próximo: ' + t.proximo);
    else if (t.fecha) p.push(fecha(t.fecha));
    if (t.personas && t.personas.length) p.push('con ' + t.personas.join(', '));
    if (abierto(t)) p.push('se movió ' + hace(t.diasSinMovimiento || 0));
    else p.push('cerrado ' + fecha(t.actualizado));
    return p.join(' · ');
  }

  /* «03/12: revisión hecha» el 3 dic -> «Revisión hecha»: la fecha ya va al costado. Solo si es el mismo día */
  function sinFecha(texto, dia) {
    var m = /^\s*(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\s*[:·–-]\s*/.exec(texto || '');
    var d = /^\d{4}-(\d{2})-(\d{2})$/.exec(dia || '');
    if (!m || !d || Number(m[1]) !== Number(d[2]) || Number(m[2]) !== Number(d[1])) return texto;
    var resto = texto.slice(m[0].length);
    return resto ? resto.charAt(0).toUpperCase() + resto.slice(1) : texto;
  }

  /* el .md de un asunto: campos «Clave: valor» y las líneas «- fecha · [origen] texto» de «## Historial» */
  function parsear(md) {
    var campos = {}, historial = [], seccion = null;
    String(md || '').split('\n').forEach(function (l) {
      var s = /^##\s+(.*)$/.exec(l);
      if (s) { seccion = s[1].trim().toLowerCase(); return; }
      if (!seccion) { var c = /^([A-Za-zÁÉÍÓÚáéíóúñ]+):\s*(.*)$/.exec(l); if (c) campos[c[1].toLowerCase()] = c[2]; return; }
      if (seccion === 'historial' && /^- /.test(l)) {
        var m = /^- (\d{4}-\d{2}-\d{2}) · (?:\[([^\]]*)\] )?(.*)$/.exec(l);
        historial.push(m ? { dia: m[1], origen: m[2] || '', texto: m[3] } : { dia: '', origen: '', texto: l.slice(2) });
      }
    });
    return { campos: campos, historial: historial };
  }

  /* la persona lo cierra («Hecho», «Descartar») o lo reabre: queda en la historia a su nombre, así el agente se entera.
     Con «Deshacer» vuelve al estado de antes */
  var DICHO = { resuelto: 'quedó como resuelto', descartado: 'quedó descartado', abierto: 'volvió a seguirse' };
  function cambiar(f, t, e, alCambiar) {
    var antes = t.estado;
    return f.estado(t.slug, e).then(function () {
      App.guardado('«' + t.titulo + '» ' + DICHO[e] + '.', function () {
        f.estado(t.slug, antes).then(function () { if (alCambiar) alCambiar(); }).catch(App.fallo);
      });
      if (alCambiar) alCambiar();
    }).catch(App.fallo);
  }
  /* ✓ y ✕ sin texto, para la fila de un asunto abierto */
  function botonesFila(f, t, alCambiar) {
    function b(ico, tit, e) {
      return h('button.btn.fantasma.icono.mem-accion', { type: 'button', title: tit, 'aria-label': tit + ': ' + t.titulo,
        onclick: function (ev) { ev.stopPropagation(); this.disabled = true; cambiar(f, t, e, alCambiar); } }, App.icono(ico));
    }
    return h('span.mem-acciones', b('ok', 'Hecho', 'resuelto'), b('cerrar', 'Descartar: ya no hace falta seguirlo', 'descartado'));
  }

  /* «⋯» de lo que se puede abrir: compartir (solo la secretaría, que es privada) y borrar */
  function masDe(a, f, ruta, titulo, hj, alCambiar) {
    var mas = [];
    if (f.privada && App.SecretariaMemoria && App.SecretariaMemoria.compartir) mas.push({ texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { hj.cerrar(); App.SecretariaMemoria.compartir(ruta, titulo, alCambiar); } });
    if (mas.length) mas.push('-');
    mas.push({ texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () {
      hj.cerrar();
      App.confirmar('¿Borrar «' + titulo + '»?', f.textoBorrar, 'Borrar', true).then(function (si) {
        if (!si) return;
        f.borrar(ruta).then(function () { App.guardado('Borrado.'); if (alCambiar) alCambiar(); }).catch(App.fallo);
      });
    } });
    return mas;
  }

  /* un asunto: su estado, lo próximo (con la fecha y con quién) y la historia, lo último arriba. Abajo, «Descartar» y
     «Hecho» (o «Reabrir» si ya está cerrado); se cierra con Esc o la X */
  function verAsunto(a, f, t, alCambiar) {
    var ruta = 'temas/' + t.slug + '.md';
    var hj = App.hoja({ titulo: t.titulo, ancho: 560, clave: 'memoria-asunto' });
    var zona = h('div.mem-asunto', App.cargando('Trayendo la historia…'));
    App.add(hj.cuerpo, zona);
    function y(fn) { return function () { hj.cerrar(); fn(); }; }
    var der = abierto(t)
      ? [h('button.btn', { type: 'button', onclick: y(function () { cambiar(f, t, 'descartado', alCambiar); }) }, 'Descartar'),
        h('button.btn.primario', { type: 'button', onclick: y(function () { cambiar(f, t, 'resuelto', alCambiar); }) }, App.icono('ok'), 'Hecho')]
      : [h('button.btn', { type: 'button', onclick: y(function () { cambiar(f, t, 'abierto', alCambiar); }) }, 'Reabrir')];
    App.add(hj.pie, App.acciones(null, der, { mas: masDe(a, f, ruta, t.titulo, hj, alCambiar) }));
    f.leer(ruta).then(function (r) {
      var d = parsear(r.texto);
      var c = compromiso(t);
      var rot = c ? (c.tipo === 'debe' ? 'Qué le debés' : 'Qué te deben') + (t.fecha ? ' · ' + cuandoCompromiso(c, t.fecha) : '')
        : t.proximo ? 'Próximo' + (t.fecha ? ' · ' + fecha(t.fecha) : '') : t.fecha ? 'Fecha · ' + fecha(t.fecha) : '';
      var con = t.personas && t.personas.length ? 'Con ' + (t.personas.length > 1 ? t.personas.slice(0, -1).join(', ') + ' y ' + t.personas[t.personas.length - 1] : t.personas[0]) : '';
      App.vaciar(zona);
      App.add(zona,
        h('div.mem-asunto-cab', insignia(t), abierto(t) ? null : h('span.ayuda', 'Cerrado ' + fecha(t.actualizado))),
        rot || con ? h('div.mem-proximo', rot ? h('div.mem-rot', rot) : null, t.proximo ? h('div.mem-proximo-txt', c ? c.texto : t.proximo) : null, con ? h('div.mem-con', con) : null) : null,
        h('div.mem-rot', 'Historia'),
        d.historial.length ? h('ul.mem-historia', d.historial.slice().reverse().map(function (e) {
          return h('li', h('span.mem-dia', e.dia ? fecha(e.dia) : ''), h('div', h('div.mem-hecho', sinFecha(e.texto, e.dia)), e.origen ? h('div.mem-origen', e.origen) : null));
        })) : h('div.ayuda', 'Todavía no tiene historia.'));
    }).catch(function (e) { App.vaciar(zona).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* un archivo de memoria (una ficha, un día), tal cual, para leer */
  function verArchivo(a, f, ruta, titulo, alCambiar) {
    f.leer(ruta).then(function (r) {
      var hj = App.hoja({ titulo: titulo, ancho: 600, clave: 'memoria-archivo' });
      App.add(hj.cuerpo, h('div.lectura.texto-plano', r.texto));
      App.add(hj.pie, App.acciones(null, App.boton.listo(hj), { mas: masDe(a, f, ruta, titulo, hj, alCambiar) }));
    }).catch(App.fallo);
  }

  /* listas de «Lo que sabe», cada una en su hoja */
  function verFichas(a, f, fichas, alCambiar) {
    var hj = App.hoja({ titulo: 'Personas y cosas · ' + a.nombre, ancho: 560, clave: 'memoria-fichas' });
    App.add(hj.cuerpo, App.caja(fichas.map(function (x) {
      return App.fila({ marca: x.tipo === 'cosa' ? 'carpeta' : 'personas', titulo: x.nombre,
        sub: (x.tipo === 'cosa' ? 'Cosa' : 'Persona') + ' · ' + x.datos + (x.datos === 1 ? ' dato' : ' datos'),
        alTocar: function () { verArchivo(a, f, 'fichas/' + x.slug + '.md', x.nombre, function () { hj.cerrar(); if (alCambiar) alCambiar(); }); } });
    })), h('div.ayuda', 'Datos que ' + a.nombre + ' se guarda de las personas y cosas con las que trata.'));
    App.add(hj.pie, App.boton.listo(hj));
  }
  function verNotas(a, texto) {
    var hj = App.hoja({ titulo: 'Notas de ' + a.nombre, ancho: 640, clave: 'memoria-notas' });
    App.add(hj.cuerpo, App.htmlSeguro(h('div.md-doc.doc-panel.notas-doc'), App.markdown(texto)));
    App.add(hj.pie, App.boton.listo(hj));
  }
  function verRespuestas(a, ps, alCambiar) {
    var hj = App.hoja({ titulo: 'Lo que respondió ' + a.nombre, ancho: 600, clave: 'memoria-respuestas' });
    App.add(hj.cuerpo, App.caja(ps.map(function (p) { return App.Conocimiento.filaPregunta(p, function () { hj.cerrar(); if (alCambiar) alCambiar(); }); })),
      h('div.ayuda', 'Preguntas de sus colegas que ya contestó. Con «Sabe de» (en su perfil), sirven para saber a quién preguntarle.'));
    App.add(hj.pie, App.boton.listo(hj));
  }

  /* las notas que escribió, sin lo que trae la plantilla (título, «Rol: …», «Estado actual de …») */
  function primeraNota(texto) {
    var ls = String(texto || '').split('\n').map(function (l) { return l.replace(/^[-*]\s+/, '').trim(); })
      .filter(function (l) { return l && !/^#/.test(l) && !/^(Rol|Estado actual)\b/i.test(l); });
    return ls[0] || '';
  }

  /* la pestaña entera. `vigente()`: si el panel sigue mostrando a este agente (para no pintar tarde) */
  function pintar(a, cuerpo, vigente) {
    vigente = vigente || function () { return true; };
    var f = fuente(a), cerradosAbiertos = false;
    var seg = h('div'), sabe = h('div');
    cuerpo.appendChild(h('div.cuerpo-panel', App.seccion('En seguimiento', seg), App.seccion('Lo que sabe', sabe)));
    /* lo último que se vio se pinta al instante; al llegar lo nuevo se repinta solo si cambió */
    var k = 'agente-memoria:' + a.id, previo = App.recordar.ver(k);
    function mostrar(rs) { pintarSeguimiento(rs[0]); pintarSabe(rs[0], rs[1], (rs[2] && rs[2].preguntas) || []); }

    function cargar() {
      var notas = f.privada ? Promise.resolve({ texto: '' }) : api().get('/api/agentes/' + encodeURIComponent(a.id) + '/conocimiento').catch(function () { return { texto: '' }; });
      var preguntas = App.Conocimiento && App.Conocimiento.filaPregunta ? api().get('/api/conocimiento/preguntas', { agente: a.id }).catch(function () { return { preguntas: [] }; }) : Promise.resolve({ preguntas: [] });
      Promise.all([f.lista(), notas, preguntas]).then(function (rs) {
        if (App.recordar.poner(k, rs) && vigente() && seg.isConnected) mostrar(rs);
      }).catch(function (e) { if (vigente() && !App.recordar.ver(k)) App.vaciar(seg).appendChild(App.avisoCaja('error', e.message)); });
    }

    function pintarSeguimiento(r) {
      var temas = r.temas || [];
      var abiertos = temas.filter(abierto).sort(function (x, y) { return (y.trabado ? 1 : 0) - (x.trabado ? 1 : 0); });
      var cerrados = temas.filter(function (t) { return !abierto(t); });
      App.vaciar(seg);
      var filas = abiertos.map(function (t) {
        return App.fila({ titulo: t.titulo, sub: linea(t), title: linea(t), estado: insignia(t), principal: botonesFila(f, t, cargar), alTocar: function () { verAsunto(a, f, t, cargar); } });
      });
      if (cerrados.length) {
        filas.push(App.fila({ titulo: 'Ya cerrado (' + cerrados.length + ')', clase: 'mem-plegar' + (cerradosAbiertos ? '.abierto' : ''), etiqueta: (cerradosAbiertos ? 'Ocultar' : 'Ver') + ' lo cerrado',
          alTocar: function () { cerradosAbiertos = !cerradosAbiertos; pintarSeguimiento(r); } }));
        if (cerradosAbiertos) cerrados.forEach(function (t) {
          filas.push(App.fila({ titulo: t.titulo, sub: linea(t), estado: insignia(t), clase: 'mem-cerrado', alTocar: function () { verAsunto(a, f, t, cargar); } }));
        });
      }
      if (!abiertos.length) seg.appendChild(App.vacio(temas.length ? 'ok' : 'reloj', temas.length ? 'Todo al día' : 'No está siguiendo nada',
        temas.length ? 'No tiene nada pendiente.' : f.privada ? 'Arma un asunto cuando algo queda pendiente: un turno, un trámite, una respuesta que espera.' : 'Arma un asunto cuando trabaja en algo que lleva tiempo o espera a alguien.'));
      if (filas.length) seg.appendChild(App.caja(filas));
    }

    function pintarSabe(r, notas, ps) {
      var fichas = r.fichas || [];
      var filas = [];
      filas.push(App.fila({ marca: 'personas', titulo: 'Personas y cosas',
        sub: fichas.length ? fichas.length + (fichas.length === 1 ? ' ficha' : ' fichas') + ' · ' + fichas.slice(0, 3).map(function (x) { return x.nombre; }).join(', ') + (fichas.length > 3 ? '…' : '') : 'Todavía ninguna',
        alTocar: fichas.length ? function () { verFichas(a, f, fichas, cargar); } : null }));
      var nota = primeraNota(notas.texto);
      if (!f.privada) filas.push(App.fila({ marca: 'lapiz', titulo: 'Sus notas', sub: nota || 'Todavía no anotó nada', title: nota || null,
        alTocar: nota ? function () { verNotas(a, notas.texto); } : null }));
      if (ps.length) filas.push(App.fila({ marca: 'charla', titulo: 'Lo que respondió', sub: ps.length + (ps.length === 1 ? ' pregunta de sus colegas' : ' preguntas de sus colegas'),
        alTocar: function () { verRespuestas(a, ps, cargar); } }));
      if (f.privada) {
        var nd = (r.dias || []).length + (r.semanas || []).length + (r.meses || []).length;
        filas.push(App.fila({ marca: 'calendario', titulo: 'Días', sub: nd ? (r.dias || []).length + ((r.dias || []).length === 1 ? ' día' : ' días') + ' en el diario' + ((r.semanas || []).length ? ' · ' + r.semanas.length + (r.semanas.length === 1 ? ' semana resumida' : ' semanas resumidas') : '') : 'Todavía no anotó nada',
          alTocar: App.SecretariaMemoria ? function () { App.SecretariaMemoria.abrir({ vista: 'dias', solo: true, alCerrar: cargar }); } : null }));
      }
      App.vaciar(sabe).appendChild(App.caja(filas));
      if (f.privada) sabe.appendChild(h('div.ayuda', 'Es privada: los demás agentes no la ven. Importar notas y borrarla, en Ajustes › Secretaría.'));
    }

    if (previo) mostrar(previo); else seg.appendChild(App.cargando('Trayendo lo que está siguiendo…'));
    cargar();
  }

  /* para la columna «Detalles» de la charla: los asuntos abiertos, lo trabado primero */
  function abiertos(a) {
    return fuente(a).lista().then(function (r) {
      return (r.temas || []).filter(abierto).sort(function (x, y) { return (y.trabado ? 1 : 0) - (x.trabado ? 1 : 0); });
    });
  }
  /* op.botones: con ✓ y ✕ (op.alCambiar se llama después de cambiarlo) */
  function filaAsunto(a, t, op) {
    op = op || {};
    var f = fuente(a);
    var base = { titulo: t.titulo, sub: linea(t), title: linea(t), estado: insignia(t, op.calmo), alTocar: function () { verAsunto(a, f, t, op.alCambiar); } };
    if (op.botones && abierto(t)) base.principal = botonesFila(f, t, op.alCambiar);
    var resto = Object.assign({}, op); delete resto.botones; delete resto.alCambiar; delete resto.calmo;
    return App.fila(Object.assign(base, resto));
  }

  App.MemoriaAgente = { pintar: pintar, abiertos: abiertos, filaAsunto: filaAsunto, compromiso: compromiso, insigniaCompromiso: insigniaCompromiso,
    cuandoCompromiso: cuandoCompromiso, verAsunto: function (a, t, alCambiar) { verAsunto(a, fuente(a), t, alCambiar); } };
})();
