/* Memoria privada de la secretaría (docs/plan-secretaria.md, «Memoria de la secretaría»). Para mirarla, la pestaña «Memoria»
   de su ficha (memoria-agente.js), como cualquier agente. Acá: el bloque «Memoria» de Ajustes › Secretaría (ir a su ficha,
   importar notas, mostrar la carpeta, borrarla), la hoja de Días que abre esa pestaña (`abrir({vista:'dias', solo:true})`)
   y, sin secretaría pero con memoria guardada, la hoja con tres vistas: Seguimiento (temas por estado y fecha: cambiar el estado, ver el historial, editar,
   compartir con la oficina, borrar), Días (el diario, los resúmenes por semana y por mes, el archivo y el estado de la
   pasada diaria de orden, con «Ordenar ahora») y Personas y cosas (fichas). Editar es escribir el .md tal cual. Es privada:
   no pasa por la Biblioteca ni por la memoria de la oficina salvo que se comparta acá.
   «Importar notas…»: pasa una carpeta de notas de la compu (Obsidian, etc.) a esta memoria, en segundo plano y con progreso.
   API: /api/secretaria/memoria (ver backend/API.md). */
(function () {
  var h = App.h;
  var api = function () { return App.api; };
  var base = '/api/secretaria/memoria';

  var ESTADOS = [['abierto', 'Abierto'], ['esperando', 'Esperando'], ['resuelto', 'Resuelto'], ['descartado', 'Descartado']];
  var nombreEstado = function (e) { return (ESTADOS.filter(function (x) { return x[0] === e; })[0] || [e, e])[1]; };
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  /* «2026-12-04 10:00» -> «4 dic 2026, 10:00» */
  function fechaCorta(f) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?$/.exec(f || '');
    if (!m) return f || '';
    return Number(m[3]) + ' ' + MESES[Number(m[2]) - 1] + ' ' + m[1] + (m[4] ? ', ' + m[4] : '');
  }
  function haceDias(n) { return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : 'hace ' + n + ' días'; }

  /* ---------------- el .md: ver, editar ---------------- */
  /* Historial de un tema: las líneas «- fecha · [origen] texto» de la sección «## Historial» */
  function historialDe(md) {
    var out = [], dentro = false;
    md.split('\n').forEach(function (l) {
      var s = /^##\s+(.*)$/.exec(l);
      if (s) { dentro = s[1].trim().toLowerCase() === 'historial'; return; }
      if (dentro && /^- /.test(l)) out.push(l.slice(2));
    });
    return out;
  }

  /* Hoja con el .md en un textarea; guarda con PUT (reindexa). */
  /* `padre` (opcional): la hoja desde donde se abre; en el celular, esto es una pantalla de adentro suya (App.empujar) */
  function editar(ruta, titulo, alGuardar, padre) {
    api().get(base + '/archivo', { ruta: ruta }).then(function (r) {
      var area = h('textarea.campo.aj-md', { rows: 18, spellcheck: 'false', 'aria-label': 'El archivo' });
      area.value = r.texto;
      var err = h('div.error-txt');
      var hj = App.empujar(padre, { titulo: 'Editar · ' + titulo, ancho: 640, clave: 'secretaria-memoria-editar' });
      App.add(hj.cuerpo, h('div.aj-grupo', area,
        h('div.ayuda', 'Es el archivo tal cual: un título («# …»), campos «Clave: valor» y secciones «## …» con una línea «- fecha · [origen] texto» por cada cosa. Si te equivocás en el formato, te lo digo al guardar.'), err));
      var guardar = h('button.btn.primario', { onclick: function () {
        guardar.disabled = true; err.textContent = '';
        api().put(base + '/archivo', { ruta: ruta, texto: area.value }).then(function () {
          hj.cerrar(); App.guardado('Guardado.'); if (alGuardar) alGuardar();
        }).catch(function (e) { err.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(guardar, { abajo: true }));
    }).catch(App.fallo);
  }

  function borrar(ruta, titulo, texto, alBorrar) {
    return App.confirmar('¿Borrar «' + titulo + '»?', texto, 'Borrar', true).then(function (si) {
      if (!si) return;
      return api().del(base + '/archivo?ruta=' + encodeURIComponent(ruta)).then(function () { App.guardado('Borrado.'); if (alBorrar) alBorrar(); }).catch(App.fallo);
    });
  }

  function compartir(ruta, titulo, alCompartir) {
    return App.confirmar('¿Compartir «' + titulo + '» con la oficina?',
      'Se le pasa un resumen a la memoria de la oficina, que leen todos los agentes. La memoria de la secretaría sigue siendo privada y no se mueve nada de ahí.', 'Compartir').then(function (si) {
      if (!si) return;
      return api().post(base + '/compartir', { ruta: ruta }).then(function (r) { App.guardado('Compartido en la memoria de la oficina (' + r.tema + ').'); if (alCompartir) alCompartir(); }).catch(App.fallo);
    });
  }

  /* Ver un archivo (día, semana, ficha) con sus acciones */
  function ver(ruta, titulo, op, alCambiar) {
    op = op || {};
    api().get(base + '/archivo', { ruta: ruta }).then(function (r) {
      var hj = App.empujar(op.padre, { titulo: titulo, ancho: 600, clave: 'secretaria-memoria-ver' });
      App.add(hj.cuerpo, h('pre.aj-md-ver.lectura', r.texto));
      /* a la vista, Editar (o Recuperar, en el archivo) y Cerrar; compartir y borrar, en «⋯» */
      var mas = [op.compartir ? { texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { hj.cerrar(); compartir(ruta, titulo, alCambiar); } } : null,
        '-', { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () { hj.cerrar(); borrar(ruta, titulo, op.borrar || 'Se borra de la memoria de la secretaría. No se puede deshacer.', alCambiar); } }].filter(Boolean);
      App.add(hj.pie, App.acciones([], [
        op.recuperar ? h('button.btn', { type: 'button', onclick: function () { hj.cerrar(); op.recuperar(); } }, 'Recuperar')
          : h('button.btn', { type: 'button', onclick: function () { hj.cerrar(); editar(ruta, titulo, alCambiar, op.padre); } }, 'Editar'),
        App.boton.listo(hj, 'Cerrar')], { mas: mas }));
    }).catch(App.fallo);
  }

  /* ---------------- la hoja ---------------- */
  function abrir(opciones) {
    opciones = opciones || {};
    var vivo = true, datos = null, vista = opciones.vista || 'seguimiento', filtro = 'abiertos';
    var A = App.Ajustes;
    /* `solo`: una sola vista, sin elegir otra (la pestaña Memoria de su ficha abre así sus Días) */
    var solo = !!opciones.solo, sec = App.secretaria ? App.secretaria() : null;
    var titulo = solo && vista === 'dias' ? 'Días' + (sec ? ' · ' + sec.nombre : ' de la secretaría') : 'Memoria de la secretaría';
    var hj = App.empujar(opciones.padre, { titulo: titulo, ancho: solo ? 640 : 780, alto: '82vh', clave: 'secretaria-memoria', alCerrar: function () { vivo = false; if (opciones.alCerrar) opciones.alCerrar(); } });
    var vistas = h('div'), caja = A.bloques([App.cargando('Abriendo la memoria…')]);
    App.add(hj.cuerpo, A.bloques([solo ? null : h('div.aj-grupo', vistas,
      h('div.ayuda', 'Lo que la secretaría va sabiendo de vos, de todas sus fuentes. Es privada: los demás agentes no la ven ni pasa por la Biblioteca; solo la comparte la oficina si vos lo decidís.')), caja]));

    function cargar() {
      return api().get(base).then(function (r) { if (vivo) { datos = r; dibujar(); } })
        .catch(function (e) { if (vivo) App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }
    /* tres vistas: control partido */
    function dibujar() {
      if (solo) { App.vaciar(caja); if (vista === 'dias') dias(); else if (vista === 'fichas') fichas(); else seguimiento(); return; }
      var abiertos = datos.temas.filter(function (t) { return t.estado === 'abierto' || t.estado === 'esperando'; }).length;
      var nDias = datos.dias.length + datos.semanas.length + (datos.meses || []).length;
      App.add(App.vaciar(vistas), App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Qué ver', valor: vista, opciones: [
        { valor: 'seguimiento', titulo: 'Seguimiento' + (abiertos ? ' (' + abiertos + ')' : '') },
        { valor: 'dias', titulo: 'Días' + (nDias ? ' (' + nDias + ')' : '') },
        { valor: 'fichas', titulo: 'Personas y cosas' + (datos.fichas.length ? ' (' + datos.fichas.length + ')' : '') }],
        alCambiar: function (v) { vista = v; dibujar(); } }));
      App.vaciar(caja);
      if (vista === 'seguimiento') seguimiento(); else if (vista === 'dias') dias(); else fichas();
    }
    function ruta3(clase, slug) { return clase + '/' + slug + '.md'; }

    /* ---- Seguimiento ---- */
    function seguimiento() {
      datos.sugerencias.forEach(function (s) {
        var ruta = (s.tipo === 'tema' ? 'temas/' : 'fichas/') + s.slug + '.md';
        caja.appendChild(App.avisoCaja('info', [h('b', 'La secretaría sugiere compartir ' + (s.tipo === 'tema' ? 'el tema' : 'la ficha') + ' «' + s.titulo + '» con la oficina.'), ' ', s.motivo], { icono: 'chispa', acciones: [
          h('button.btn.chico', { type: 'button', onclick: function () { api().post(base + '/sugerencia/descartar', { ruta: ruta }).then(cargar).catch(App.fallo); } }, 'Ahora no'),
          h('button.btn.chico.primario', { type: 'button', onclick: function () { compartir(ruta, s.titulo, cargar); } }, 'Compartir')] }));
      });
      var trabados = datos.temas.filter(function (t) { return t.trabado; }).length;
      /* cinco filtros: control partido */
      var elegir = App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Mostrar', valor: filtro, opciones: [
        { valor: 'abiertos', titulo: 'Abiertos', sub: 'Abiertos y esperando' }, { valor: 'trabados', titulo: 'Trabados' + (trabados ? ' (' + trabados + ')' : ''), sub: 'Trabados o con la fecha pasada' },
        { valor: 'resuelto', titulo: 'Resueltos' }, { valor: 'descartado', titulo: 'Descartados' }, { valor: 'todos', titulo: 'Todos' }],
        alCambiar: function (v) { filtro = v; dibujar(); } });
      var temas = datos.temas.filter(function (t) {
        if (filtro === 'abiertos') return t.estado === 'abierto' || t.estado === 'esperando';
        if (filtro === 'trabados') return t.trabado;
        return filtro === 'todos' || t.estado === filtro;
      });
      /* con fecha primero (la más próxima), después por movimiento */
      temas.sort(function (a, b) { return (a.fecha ? 0 : 1) - (b.fecha ? 0 : 1) || (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0); });
      var ayuda = 'Si algo lleva más de ' + datos.limites.diasSinMovimiento + ' días sin moverse o ya pasó su fecha, la secretaría lo marca en su reporte («Seguimiento»).';
      caja.appendChild(h('div.aj-grupo', elegir,
        temas.length ? App.caja(temas.map(tema))
          : App.vacio('ok', filtro === 'abiertos' ? 'Todo al día' : 'No hay temas así', filtro === 'abiertos' ? 'La secretaría arma los temas cuando revisa tus fuentes y cuando charlan.' : null),
        h('div.ayuda', ayuda)));
    }

    /* el historial de un tema: una pantalla de adentro (una hoja encima en la compu) con una fila por cosa */
    function verHistorial(t) {
      var ruta = 'temas/' + t.slug + '.md';
      var hp = App.empujar(hj, { titulo: t.titulo, ancho: 560 });
      var zona = h('div.aj-grupo', App.cargando('Trayendo el historial…'));
      App.add(hp.cuerpo, App.seccion('Historial', zona));
      App.add(hp.pie, App.acciones([], [h('button.btn', { type: 'button', onclick: function () { hp.cerrar(); editar(ruta, t.titulo, cargar, hj); } }, 'Editar'), App.boton.listo(hp)]));
      api().get(base + '/archivo', { ruta: ruta }).then(function (r) {
        var ls = historialDe(r.texto);
        App.vaciar(zona);
        if (!ls.length) { zona.appendChild(h('div.ayuda', 'Todavía no tiene historial.')); return; }
        zona.appendChild(App.caja(ls.map(function (l) {
          var m = /^(\d{4}-\d{2}-\d{2}) · (?:\[([^\]]*)\] )?(.*)$/.exec(l);
          return m ? App.fila({ cmp: true, titulo: m[3], sub: fechaCorta(m[1]) + (m[2] ? ' · ' + m[2] : ''), title: m[3] }) : App.fila({ cmp: true, titulo: l });
        })));
      }).catch(function (e) { App.vaciar(zona).appendChild(App.avisoCaja('error', e.message)); });
    }

    /* un tema: su estado como insignia (ámbar si está trabado: te espera), la fecha y con quién; tocarlo abre su
       historial; cambiar el estado, editar, compartir y borrar en «⋯» */
    function tema(t) {
      var ruta = 'temas/' + t.slug + '.md';
      var pasado = t.fecha && t.fecha.slice(0, 10) < hoy();
      /* un compromiso («Le debe:» / «Le deben:»): su insignia y el texto sin ese comienzo (memoria-agente.js) */
      var M = App.MemoriaAgente, c = M && M.compromiso(t);
      var estado = t.trabado ? App.estado('te_espera', { texto: pasado ? 'Fecha pasada' : 'Sin movimiento' })
        : c ? M.insigniaCompromiso(c)
        : App.estado(t.estado === 'resuelto' ? 'listo' : nombreEstado(t.estado), t.estado === 'resuelto' ? { texto: 'Resuelto' } : null);
      var sub = [t.fecha ? fechaCorta(t.fecha) : null, c ? c.texto || null : t.proximo ? 'Próximo: ' + t.proximo : null, t.personas.length ? 'con ' + t.personas.join(', ') : null,
        'se movió ' + haceDias(t.diasSinMovimiento)].filter(Boolean).join(' · ');
      var cambiar = ESTADOS.filter(function (e) { return e[0] !== t.estado; }).map(function (e) {
        return { texto: 'Pasar a ' + e[1].toLowerCase(), accion: function () {
          api().post(base + '/tema', { slug: t.slug, estado: e[0] }).then(function () { App.guardado('«' + t.titulo + '» pasó a ' + e[1].toLowerCase() + '.'); return cargar(); }).catch(function (x) { App.fallo(x); dibujar(); });
        } };
      });
      return App.fila({ titulo: t.titulo, sub: sub, estado: estado, alTocar: function () { verHistorial(t); },
        mas: [{ titulo: 'Estado: ' + nombreEstado(t.estado) }].concat(cambiar, ['-',
          { texto: 'Historial', icono: 'reloj', accion: function () { verHistorial(t); } },
          { texto: 'Editar', icono: 'lapiz', accion: function () { editar(ruta, t.titulo, cargar, hj); } },
          { texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { compartir(ruta, t.titulo, cargar); } },
          '-', { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () { borrar(ruta, t.titulo, 'Se borra el tema y su historial de la memoria de la secretaría. No se puede deshacer.', cargar); } }]) });
    }
    function hoy() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

    /* ---- Días ---- */
    /* La pasada diaria de orden: cómo terminó la última, qué falta y el botón «Ordenar ahora». */
    function estadoOrden() {
      var pend = datos.pendientes || {}, orden = datos.orden || {}, u = orden.ultima;
      var faltan = [];
      if (pend.dias && pend.dias.length) faltan.push(pend.dias.length + (pend.dias.length === 1 ? ' día por resumir' : ' días por resumir'));
      if (pend.semanas && pend.semanas.length) faltan.push(pend.semanas.length + (pend.semanas.length === 1 ? ' semana por condensar' : ' semanas por condensar'));
      if (pend.meses && pend.meses.length) faltan.push(pend.meses.length + (pend.meses.length === 1 ? ' mes por juntar' : ' meses por juntar'));
      var linea;
      if (orden.corriendo) linea = 'Ordenando la memoria ahora…';
      else if (!u) linea = 'Todavía no se ordenó.';
      else {
        var cuando = u.terminada ? new Date(u.terminada * 1000) : new Date(u.creada * 1000);
        var hechos = [];
        if (u.hechos.dias) hechos.push(u.hechos.dias + (u.hechos.dias === 1 ? ' día resumido' : ' días resumidos'));
        if (u.hechos.semanas) hechos.push(u.hechos.semanas + (u.hechos.semanas === 1 ? ' semana condensada' : ' semanas condensadas'));
        if (u.hechos.meses) hechos.push(u.hechos.meses + (u.hechos.meses === 1 ? ' mes juntado' : ' meses juntados'));
        var temas = u.temasNuevos.length + u.temasActualizados.length;
        if (temas) hechos.push(temas + (temas === 1 ? ' tema puesto al día' : ' temas puestos al día'));
        var como = { ok: 'terminó bien', incompleta: 'quedó a medias (se reintenta en un rato)', error: 'falló (se reintenta en un rato)', incierta: 'se cortó al cerrar la app' }[u.estado] || u.estado;
        linea = 'Última vez: ' + fechaCorta(u.dia) + ' a las ' + App.hora(cuando) + ', ' + como + (hechos.length ? ' · ' + hechos.join(', ') : '') + '.';
      }
      var boton = A.boton('Ordenar ahora', function () {
        boton.disabled = true;
        api().post(base + '/ordenar', {}).then(function (r) {
          App.guardado(r.orden ? 'La secretaría está ordenando su memoria.' : r.motivo);
          return cargar();
        }).catch(function (e) { App.fallo(e); boton.disabled = false; });
      });
      return A.lista(null, [App.fila({ marca: 'recargar', titulo: 'Orden de la memoria', sub: faltan.length ? 'Falta: ' + faltan.join(', ') : 'No falta nada',
        estado: orden.corriendo ? App.estado('trabajando', { texto: 'Ordenando' }) : null, principal: orden.corriendo ? null : boton })], linea);
    }
    /* mientras ordena, refresca cada tanto hasta que termine */
    var siguiendo = false;
    function seguir() {
      if (siguiendo || !vivo || !datos.orden || !datos.orden.corriendo) return;
      siguiendo = true;
      setTimeout(function () { siguiendo = false; if (vivo) cargar(); }, 4000);
    }
    /* un archivo de la memoria: tocarlo lo abre; editar y borrar en «⋯» */
    function filaArchivo(ruta, titulo, sub, textoBorrar, op) {
      op = op || {};
      var verlo = function () { ver(ruta, titulo, { padre: hj, borrar: textoBorrar, compartir: op.compartir }, cargar); };
      return App.fila({ titulo: titulo, sub: sub || null, estado: op.estado || null, alTocar: verlo,
        mas: [{ texto: 'Ver', icono: 'libro', accion: verlo }, { texto: 'Editar', icono: 'lapiz', accion: function () { editar(ruta, titulo, cargar, hj); } },
          op.compartir ? { texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { compartir(ruta, titulo, cargar); } } : null,
          '-', { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () { borrar(ruta, titulo, textoBorrar, cargar); } }].filter(Boolean) });
    }

    function dias() {
      caja.appendChild(estadoOrden());
      var meses = datos.meses || [], archivo = datos.archivo || [];
      var ayuda = 'Cada revisión anota en el diario lo relevante de cada fuente, con su origen. Una vez por día la secretaría ordena su memoria: resume los días, junta los de más de '
        + datos.limites.diasCondensar + ' días en un resumen por semana y, pasados ' + Math.round(datos.limites.diasMeses / 30) + ' meses, las semanas en un resumen por mes. Con lo que lee pone al día los temas. Lo que condensa queda '
        + datos.limites.diasArchivo + ' días en el archivo, por si hace falta recuperarlo.';
      if (!datos.dias.length && !datos.semanas.length && !meses.length) caja.appendChild(h('div.aj-grupo', App.vacio('calendario', 'Todavía no hay nada anotado', null), h('div.ayuda', ayuda)));
      if (datos.dias.length) caja.appendChild(A.lista('Diario', datos.dias.map(function (d) {
        return filaArchivo('diario/' + d.dia + '.md', 'Diario del ' + fechaCorta(d.dia), d.entradas + (d.entradas === 1 ? ' anotación' : ' anotaciones') + (d.resumen ? ' · con resumen' : ''), 'Se borra este día del diario. No se puede deshacer.');
      }), ayuda));
      if (datos.semanas.length) caja.appendChild(A.lista('Semanas resumidas', datos.semanas.map(function (s) {
        return filaArchivo('semanas/' + s.semana + '.md', 'Semana del ' + fechaCorta(s.desde) + ' al ' + fechaCorta(s.hasta), s.semana, 'Se borra el resumen de esa semana. Sus días, si siguen en el archivo, se pueden recuperar. No se puede deshacer.');
      })));
      if (meses.length) caja.appendChild(A.lista('Meses resumidos', meses.map(function (m) {
        var nombre = new Date(Number(m.mes.slice(0, 4)), Number(m.mes.slice(5, 7)) - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
        return filaArchivo('meses/' + m.mes + '.md', nombre.charAt(0).toUpperCase() + nombre.slice(1), null, 'Se borra el resumen de ese mes. No se puede deshacer.');
      })));
      if (archivo.length) caja.appendChild(A.lista('Archivo', archivo.map(function (x) {
        var ruta = 'archivo/' + x.nombre + '.md';
        var t = x.tipo === 'dia' ? 'Diario del ' + fechaCorta(x.nombre) : 'Semana ' + x.nombre;
        var recuperar = function () {
          api().post(base + '/recuperar', { nombre: x.nombre }).then(function () { App.guardado('Recuperado: «' + t + '» volvió a la memoria.'); return cargar(); }).catch(App.fallo);
        };
        return App.fila({ titulo: t, sub: x.borra ? 'se borra el ' + fechaCorta(x.borra) : null, principal: A.boton('Recuperar', recuperar),
          alTocar: function () { ver(ruta, t, { padre: hj, recuperar: recuperar, borrar: 'Se borra ya del archivo. No se puede deshacer.' }, cargar); } });
      }), 'Lo que ya quedó en un resumen. Se borra solo; si un resumen salió mal, recuperalo y la próxima pasada lo vuelve a condensar.'));
      seguir();
    }

    /* ---- Personas y cosas ---- */
    function fichas() {
      var ayuda = 'Datos estables, cada uno con su fecha y de dónde salió: con quién se atiende mamá, cuándo vencen las cuotas del colegio.';
      if (!datos.fichas.length) { caja.appendChild(h('div.aj-grupo', App.vacio('personas', 'Todavía no hay fichas', null), h('div.ayuda', ayuda))); return; }
      caja.appendChild(A.lista(null, datos.fichas.map(function (f) {
        return filaArchivo(ruta3('fichas', f.slug), f.nombre, f.tipo + ' · ' + f.datos + (f.datos === 1 ? ' dato' : ' datos') + ' · ' + fechaCorta(f.actualizado),
          'Se borra la ficha de la memoria de la secretaría. No se puede deshacer.', { compartir: true });
      }), ayuda));
    }

    /* pie: importar y listo a la vista; mostrar la carpeta y borrar todo en «⋯» */
    var masPie = [App.nativo && App.nativo.disco && App.nativo.revelar ? { texto: 'Mostrar la carpeta', icono: 'carpeta', accion: function () {
      api().post(base + '/carpeta', {}).then(function (r) { App.nativo.revelar(r.ruta); }).catch(App.fallo);
    } } : null, '-', { texto: 'Borrar la memoria', icono: 'papelera', peligro: true, accion: function () { borrarTodo(cargar); } }].filter(Boolean);
    if (solo) App.add(hj.pie, App.boton.listo(hj));
    else App.add(hj.pie, App.acciones([], [h('button.btn', { type: 'button', onclick: function () { importar(cargar, hj); } }, 'Importar notas…'), App.boton.listo(hj)], { mas: masPie }));
    cargar();
  }

  /* ---------------- importar notas ---------------- */
  /* Una carpeta de notas de tu compu (por ejemplo de Obsidian) que la secretaría lee y ordena en su memoria. Nunca se toca la
     carpeta: solo se lee. Primero «Analizar» (cuántos archivos y cuánto texto, sin gastar nada), después confirmar. En segundo
     plano, por tandas, con progreso y «Cancelar». API: /api/secretaria/memoria/importar* (ver backend/API.md). */
  var imp = '/importar';
  function num(n) { return Number(n || 0).toLocaleString('es-AR'); }
  function plural(n, uno, varios) { return num(n) + ' ' + (n === 1 ? uno : varios); }
  var ESTADO_IMP = { pendiente: 'Por empezar', corriendo: 'Importando', terminada: 'Terminada', fallida: 'Falló', cancelada: 'Cancelada', cortada: 'Se cortó' };

  function importar(alCerrar, padre) {
    var vivo = true, timer = null, analisis = null, ruta = '';
    var A = App.Ajustes;
    var hj = App.empujar(padre, { titulo: 'Importar notas a la memoria', ancho: 640, clave: 'secretaria-memoria-importar', alCerrar: function () { vivo = false; if (timer) clearTimeout(timer); if (alCerrar) alCerrar(); } });
    var caja = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, A.bloques([caja, err]));
    App.add(hj.pie, App.boton.listo(hj, 'Cerrar'));

    function cargar() {
      return api().get(base + imp).then(function (r) { if (vivo) dibujar(r); })
        .catch(function (e) { if (vivo) App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }
    function sondear() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { if (vivo) cargar(); }, 2000);
    }

    function dibujar(r) {
      App.vaciar(caja); err.textContent = '';
      var u = r.importacion;
      if (u && (u.estado === 'pendiente' || u.estado === 'corriendo')) { progreso(u); sondear(); return; }
      if (u && u.estado === 'cortada') cortada(u);
      else if (u) ultima(u);
      formulario(r, u);
    }

    /* ---- en curso: la barra (su ancho es el avance) y «Cancelar» ---- */
    function progreso(u) {
      var pct = u.tandasTotal ? Math.round(100 * u.tandasHechas / u.tandasTotal) : 0;
      var cancelar = A.boton(u.cancelando ? 'Cancelando…' : 'Cancelar', function () {
        cancelar.disabled = true;
        api().post(base + imp + '/cancelar', {}).then(cargar).catch(function (e) { err.textContent = e.message; cancelar.disabled = false; });
      });
      cancelar.disabled = !!u.cancelando;
      var barra = h('div.aj-barra', h('i', { style: { width: pct + '%' } }));
      caja.appendChild(h('div.aj-grupo',
        App.caja([App.fila({ marca: 'abrir', titulo: u.cancelando ? 'Cancelando…' : 'Importando las notas…', sub: 'Tanda ' + Math.min(u.tandasHechas + 1, u.tandasTotal) + ' de ' + u.tandasTotal + ' · ' + pct + '%',
          estado: App.estado('trabajando', { texto: u.cancelando ? 'Cancelando' : 'Importando' }), principal: cancelar }), h('div.aj-barra-fila', barra)]),
        h('div.ayuda', 'De «' + u.carpeta + '»: ' + plural(u.archivos, 'archivo', 'archivos') + ' en ' + plural(u.tandasTotal, 'tanda', 'tandas')
          + '. Sigue sola, aunque cierres esta ventana. ' + (u.cancelando ? 'La tanda que está corriendo termina y no sale ninguna más. ' : 'Podés seguir usando la oficina. ')
          + 'Hasta ahora: ' + plural(u.resultado.temasNuevos + u.resultado.temasActualizados, 'tema', 'temas') + ', ' + plural(u.resultado.fichasNuevas + u.resultado.fichasActualizadas, 'ficha', 'fichas') + ' y ' + plural(u.resultado.dias, 'día', 'días') + ' del diario'
          + (u.errores.length ? ' · ' + plural(u.errores.length, 'tanda con error', 'tandas con error') : '') + '.')));
    }

    /* ---- se cortó: se puede seguir (una advertencia, con sus dos salidas) ---- */
    function cortada(u) {
      caja.appendChild(App.avisoCaja('aviso', [h('b', 'La importación se cortó en la tanda ' + (u.tandasHechas + 1) + ' de ' + u.tandasTotal + '.'),
        ' Se cerró la app a mitad. Lo que ya se importó está guardado y no se repite: seguís desde donde quedó, o la dejás así.'], { acciones: [
        h('button.btn.chico', { type: 'button', onclick: function () { api().post(base + imp + '/cancelar', {}).then(cargar).catch(function (e) { err.textContent = e.message; }); } }, 'Dejarla así'),
        h('button.btn.chico.primario', { type: 'button', onclick: function () { api().post(base + imp + '/reanudar', {}).then(cargar).catch(function (e) { err.textContent = e.message; }); } }, 'Seguir')] }));
    }

    /* ---- la última importación ---- */
    function ultima(u) {
      var r = u.resultado;
      var detalle = u.estado === 'terminada' || u.estado === 'cancelada' || u.estado === 'fallida'
        ? plural(r.temasNuevos, 'tema nuevo', 'temas nuevos') + ' y ' + num(r.temasActualizados) + ' actualizados · ' + plural(r.fichasNuevas, 'ficha nueva', 'fichas nuevas') + ' y ' + num(r.fichasActualizadas) + ' actualizadas · ' + plural(r.dias, 'día', 'días') + ' del diario'
        : '';
      caja.appendChild(A.lista(null, [App.fila({ marca: 'abrir', titulo: 'Última importación · «' + u.carpeta + '»', title: u.carpeta,
        sub: plural(u.archivos, 'archivo', 'archivos') + ' · ' + plural(u.tandasHechas, 'tanda', 'tandas') + ' de ' + num(u.tandasTotal),
        estado: App.estado(u.estado === 'terminada' ? 'listo' : u.estado === 'fallida' ? 'fallo' : (ESTADO_IMP[u.estado] || u.estado), u.estado === 'terminada' ? { texto: 'Terminada' } : null),
        principal: A.boton('Volver a importar', function () { ruta = u.carpeta; analizar(true); }) })],
        (detalle ? detalle + '. ' : '') + '«Volver a importar» procesa solo lo nuevo o lo que cambió.'));
      if (u.errores.length) caja.appendChild(App.avisoCaja('error', plural(u.errores.length, 'tanda no se pudo hacer', 'tandas no se pudieron hacer') + ': ' + u.errores.map(function (e) { return e.mensaje; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).slice(0, 2).join(' · ')));
    }

    /* ---- elegir la carpeta y analizar ---- */
    function formulario(r, u) {
      if (!r.secretaria) {
        caja.appendChild(App.vacio('personas', 'Primero configurá la secretaría', 'En Ajustes › Secretaría: la importación la hace quien la atiende.'));
        return;
      }
      if (!ruta && u) ruta = u.carpeta;
      var campo = h('input.campo', { type: 'text', placeholder: '/Users/vos/Documents/Obsidian/Notas', spellcheck: 'false', value: ruta, 'aria-label': 'Carpeta con las notas' });
      campo.addEventListener('input', function () { ruta = campo.value; if (analisis) { analisis = null; App.vaciar(resultado); } });
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') analizar(false); });
      var elegir = App.elegirCarpeta ? h('button.btn', { type: 'button', onclick: function () {
        App.elegirCarpeta('Elegí la carpeta con las notas', { inicio: ruta || undefined }).then(function (x) { if (x) { ruta = x; campo.value = x; analizar(false); } });
      } }, 'Elegir…') : null;
      resultado = h('div.aj-bloques');
      caja.appendChild(App.seccion('Una carpeta de notas', [h('div.aj-form-clave', campo, elegir, h('button.btn.primario', { type: 'button', onclick: function () { analizar(false); } }, 'Analizar')),
        h('div.ayuda', 'Pasá a la memoria de la secretaría lo que tengas anotado en otro lado: resúmenes por día, datos de salud, trámites… Lee los .md, .txt, PDF y Word de la carpeta y sus subcarpetas (no las ocultas ni las imágenes) y lo ordena en fichas, temas en seguimiento y el diario. La carpeta no se toca: solo se lee. Tiene que estar en esta misma compu.')]));
      caja.appendChild(resultado);
    }
    var resultado = h('div');

    function analizar(desdeUltima) {
      if (!ruta.trim()) { err.textContent = 'Poné la ruta de la carpeta con las notas.'; return; }
      err.textContent = '';
      var pedido = ruta;
      App.vaciar(resultado).appendChild(App.cargando('Leyendo la carpeta…'));
      api().post(base + imp + '/analizar', { ruta: pedido }).then(function (a) {
        if (!vivo || pedido !== ruta) return;
        analisis = a; App.vaciar(resultado); mostrarAnalisis(a, desdeUltima);
      }).catch(function (e) { App.vaciar(resultado); err.textContent = e.message; });
    }

    function mostrarAnalisis(a, desdeUltima) {
      if (a.activa) { resultado.appendChild(App.avisoCaja('info', 'Ya hay una importación en curso.')); return; }
      var partes = [];
      if (a.iguales) partes.push(plural(a.iguales, 'ya está importado', 'ya están importados'));
      if (a.nuevos && a.cambiados) partes.push(num(a.nuevos) + ' nuevos y ' + num(a.cambiados) + ' cambiados');
      if (!a.archivos) {
        resultado.appendChild(App.avisoCaja('info', [h('b', a.iguales ? 'No hay nada nuevo para importar. ' : 'No encontré archivos de texto para importar. '),
          a.iguales ? 'Todo lo de esa carpeta ya está en la memoria de la secretaría.' : 'Busqué .md, .txt, PDF, Word y similares, sin las carpetas ocultas.']));
      } else {
        var ir = A.boton('Importar ' + plural(a.archivos, 'archivo', 'archivos'), function () {
          ir.disabled = true;
          api().post(base + imp + '/empezar', { ruta: a.carpeta }).then(function () { App.guardado('Empezó la importación.'); return cargar(); })
            .catch(function (e) { err.textContent = e.message; ir.disabled = false; });
        }, true);
        App.add(resultado,
          App.caja(App.fila({ marca: 'abrir', titulo: (desdeUltima || a.iguales ? 'Hay para importar: ' : 'Para importar: ') + plural(a.archivos, 'archivo', 'archivos') + ', ' + num(a.caracteres) + ' caracteres',
            sub: 'Va en ' + plural(a.tandas, 'tanda', 'tandas') + ' de unos ' + num(a.tandaChars) + ' caracteres' + (partes.length ? ' · ' + partes.join(' · ') : ''), principal: ir })),
          App.avisoCaja('aviso', 'Usa Claude en proporción al texto. Cada tanda es una corrida de ' + (a.secretaria ? a.secretaria.nombre : 'la secretaría') + ' con su memoria (un chat de unos minutos), así que ' + plural(a.tandas, 'tanda gasta', 'tandas gastan') + ' del plan, y las notas largas más. Corre en segundo plano y la podés cancelar. Lo que importa es lo que va a la memoria, no una copia de las notas.'));
      }
      if (a.salteadosTotal) {
        var por = Object.keys(a.resumenSalteados || {}).map(function (m) { return a.resumenSalteados[m] + ' ' + m; }).join(' · ');
        resultado.appendChild(h('details.aj-detalle', h('summary', 'No se importan: ' + por),
          App.caja(a.salteados.map(function (s) { return App.fila({ cmp: true, titulo: s.ruta, sub: s.motivo, title: s.ruta }); }), 'aj-lista-alta'),
          a.salteadosTotal > a.salteados.length ? h('div.ayuda', 'Y ' + num(a.salteadosTotal - a.salteados.length) + ' más.') : null));
      }
    }

    cargar();
  }

  function borrarTodo(alBorrar) {
    return App.confirmar('¿Borrar toda la memoria de la secretaría?', 'Se borran su diario, los temas en seguimiento y las fichas. No se puede deshacer, y la secretaría empieza de cero. Lo que ya compartiste con la oficina queda ahí.', 'Borrar la memoria', true).then(function (si) {
      if (!si) return;
      return api().del(base).then(function () { App.guardado('La memoria de la secretaría quedó vacía.'); if (alBorrar) alBorrar(); }).catch(App.fallo);
    });
  }

  /* ---------------- bloque para Ajustes › Secretaría ---------------- */
  /* Lo que es configuración de su memoria: ir a verla (su ficha › Memoria), importar notas, mostrar la carpeta y borrarla.
     `siempre`: mostrarlo aunque todavía no haya nada (con secretaría). Sin eso, solo si hay memoria guardada.
     `padre`: la sección de Ajustes donde está (en el celular, la importación se abre como pantalla suya) */
  function bloque(siempre, padre) {
    var caja = h('div.aj-grupo'), estadoImp = h('div.ayuda');
    function cargar() {
      api().get(base).then(function (r) {
        App.vaciar(caja);
        var abiertos = r.temas.filter(function (t) { return t.estado === 'abierto' || t.estado === 'esperando'; }).length;
        var vacia = !r.temas.length && !r.dias.length && !r.fichas.length && !r.semanas.length;
        if (vacia && !siempre) return;
        var sec = App.secretaria ? App.secretaria() : null;
        var resumen = vacia ? 'Todavía no anotó nada: empieza en la próxima revisión'
          : abiertos + (abiertos === 1 ? ' asunto en seguimiento' : ' asuntos en seguimiento') + ' · ' + r.fichas.length + (r.fichas.length === 1 ? ' ficha' : ' fichas') + ' · ' + r.dias.length + (r.dias.length === 1 ? ' día' : ' días') + ' en el diario';
        /* con secretaría, su memoria se mira en su ficha; sin secretaría (quedó memoria de antes), en la hoja de siempre */
        var verla = sec && App.Agente ? function () { if (App.Ajustes && App.Ajustes.cerrar) App.Ajustes.cerrar(); App.Agente.abrir(sec.id, 'notas'); }
          : function () { abrir({ alCerrar: cargar, padre: padre }); };
        var filas = [App.fila({ marca: 'libro', titulo: sec ? 'Ver lo que sigue ' + sec.nombre : 'Ver la memoria', sub: sec ? 'En su ficha, en Memoria · ' + resumen : resumen, alTocar: verla }),
          App.fila({ marca: 'abrir', titulo: 'Importar notas…', sub: 'De una carpeta de la compu (Obsidian, etc.)', alTocar: function () { importar(cargar, padre); } })];
        if (App.nativo && App.nativo.disco && App.nativo.revelar) filas.push(App.fila({ marca: 'carpeta', titulo: 'Mostrar la carpeta', alTocar: function () {
          api().post(base + '/carpeta', {}).then(function (x) { App.nativo.revelar(x.ruta); }).catch(App.fallo);
        } }));
        if (!vacia) filas.push(App.fila({ titulo: 'Borrar la memoria', clase: 'peligro', flecha: false, alTocar: function () { borrarTodo(cargar); } }));
        App.add(caja, App.seccion('Memoria', [App.caja(filas), estadoImp,
          h('div.ayuda', 'Lo que la secretaría va sabiendo de vos, de WhatsApp, Gmail, el calendario y lo que charlan. Es privada: no la ven los demás agentes ni pasa por la Biblioteca.')]));
      }).catch(function () {});
      api().get(base + imp).then(function (r) {
        var u = r.importacion;
        if (!u || (u.estado !== 'pendiente' && u.estado !== 'corriendo' && u.estado !== 'cortada')) return;
        estadoImp.textContent = u.estado === 'cortada' ? 'Hay una importación de notas cortada en la tanda ' + (u.tandasHechas + 1) + ' de ' + u.tandasTotal + ': abrí «Importar notas…» para seguirla.'
          : 'Importando notas: tanda ' + Math.min(u.tandasHechas + 1, u.tandasTotal) + ' de ' + u.tandasTotal + '.';
      }).catch(function () {});
    }
    cargar();
    return caja;
  }

  /* ir a su memoria: la ficha de la secretaría, en Memoria (sin secretaría, la hoja de siempre) */
  function verMemoria() {
    var sec = App.secretaria ? App.secretaria() : null;
    if (sec && App.Agente) App.Agente.abrir(sec.id, 'notas'); else abrir();
  }

  App.SecretariaMemoria = { abrir: abrir, bloque: bloque, importar: importar, ver: ver, compartir: compartir, verMemoria: verMemoria };
})();
