/* Ajustes › Secretos (bocetos/secretos/flujo-token.html): valores que se pegan una sola vez (un token, un email y una
   clave, lo que pida cada app) y que los agentes usan sin verlos, en llamadas a una API o como variables de un comando.
   Cada secreto tiene los campos que quieras. La lista muestra sus campos, para qué hosts es, si sirve en comandos, quién
   lo usa, el último uso y el vencimiento; nunca un valor (la API no lo devuelve). Qué agente puede usar cada uno se elige
   desde los dos lados: en su ficha › Permisos («Usar <nombre>», App.Secretos.seccionAgente) y en el detalle del secreto
   («Quién lo puede usar», un interruptor por agente). Los dos tocan el mismo permiso «secreto:<nombre>» con permisoAgente. API: GET/POST /api/secretos, PUT/DELETE /api/secretos/:nombre, POST /api/secretos/probar,
   POST /api/secretos/:nombre/probar, GET /api/secretos/:nombre/usos, DELETE /api/secretos/:nombre/siempre. */
window.App = window.App || {};
App.Secretos = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var cache = null;   // la última lista (para la ficha del agente)

  function cargar() { return api().get('/api/secretos').then(function (r) { cache = r; return r; }); }

  /* los servicios conocidos vienen del backend (GET /api/secretos: campos, hosts y encabezados de cada uno) */
  function servicios() { return (cache && cache.servicios) || [{ id: 'otro', titulo: 'Otro', sub: 'los campos que quieras', campos: [], hosts: [], encabezados: [] }]; }
  var reCampo = /^[a-z0-9_]{1,30}$/;

  /* Editor de campos: una fila por campo con su valor (contraseña). `inicial`: [{nombre, fijo?, guardado?}]; los fijos (los
     de un servicio conocido) no se renombran ni se sacan; los guardados dejan el valor vacío = sin cambios.
     .valores() → {nombre: valor | null (sacar)} o lanza Error con lo que falta. */
  function editorCampos(inicial, op) {
    op = op || {};
    var filas = [];
    var caja = h('div.secreto-campos');
    var mas = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { agregar({ nombre: '' }); var f = filas[filas.length - 1]; if (f) f.nombre.focus(); } }, App.icono('mas'), 'Agregar campo');
    function agregar(c) {
      var nombre = h('input.campo', { value: c.nombre || '', placeholder: 'nombre (ej. clave)', maxlength: 30, spellcheck: 'false', autocomplete: 'off', disabled: !!(c.fijo || c.guardado) });
      var valor = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: c.guardado ? 'sin cambios' : 'Pegá el valor' });
      var f = { c: c, nombre: nombre, valor: valor, sacado: false };
      var quitar = c.fijo ? h('span.secreto-fijo', { title: 'Lo usa el servicio' }, App.icono('candado')) : h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Sacar este campo', onclick: function () {
        if (c.guardado) { f.sacado = !f.sacado; fila.classList.toggle('sacado', f.sacado); valor.disabled = f.sacado; }
        else { filas.splice(filas.indexOf(f), 1); fila.remove(); }
      } }, App.icono('cerrar'));
      var fila = h('div.secreto-campo', nombre, valor, quitar);
      filas.push(f);
      caja.insertBefore(fila, mas);
      return f;
    }
    caja.appendChild(mas);
    inicial.forEach(agregar);
    if (!inicial.length) agregar({ nombre: '' });
    caja.valores = function () {
      var out = {}, vistos = {};
      filas.forEach(function (f) {
        var n = f.nombre.value.trim().toLowerCase(), v = f.valor.value;
        if (f.c.guardado) { if (f.sacado) out[n] = null; else if (v.trim()) out[n] = v; vistos[n] = true; return; }
        if (!n && !v.trim()) return;
        if (!reCampo.test(n)) throw new Error('El campo «' + (n || '(sin nombre)') + '» va en minúsculas, con letras, números o «_».');
        if (vistos[n]) throw new Error('El campo «' + n + '» está repetido.');
        if (!v.trim()) throw new Error('Falta el valor de «' + n + '».');
        vistos[n] = true; out[n] = v;
      });
      return out;
    };
    caja.nombres = function () { return filas.filter(function (f) { return !f.sacado; }).map(function (f) { return f.nombre.value.trim().toLowerCase(); }).filter(Boolean); };
    caja.vaciar = function () { filas.forEach(function (f) { f.valor.value = ''; }); };
    return caja;
  }

  /* Editor de encabezados automáticos: [{cabecera, valor}] con {{campo}} en el valor. .valor() → la lista. */
  function editorEncabezados(inicial) {
    var filas = [];
    var caja = h('div.secreto-campos');
    var mas = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { agregar({}); } }, App.icono('mas'), 'Agregar encabezado');
    function agregar(e) {
      var cab = h('input.campo', { value: e.cabecera || '', placeholder: 'Authorization', spellcheck: 'false', autocomplete: 'off' });
      var val = h('input.campo', { value: e.valor || '', placeholder: 'Bearer {{token}}', spellcheck: 'false', autocomplete: 'off' });
      var f = { cab: cab, val: val };
      var fila = h('div.secreto-campo', cab, val, h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Sacar', onclick: function () { filas.splice(filas.indexOf(f), 1); fila.remove(); } }, App.icono('cerrar')));
      filas.push(f);
      caja.insertBefore(fila, mas);
    }
    caja.appendChild(mas);
    (inicial || []).forEach(agregar);
    caja.valor = function () { return filas.map(function (f) { return { cabecera: f.cab.value.trim(), valor: f.val.value.trim() }; }).filter(function (e) { return e.cabecera || e.valor; }); };
    return caja;
  }

  function avisoComandos() {
    return App.avisoCaja('aviso', 'Un agente lo puede usar como variable de entorno de un comando (wrangler, un script). La oficina saca los valores de la salida, pero un agente que quisiera podría filtrarlos igual (por ejemplo en base64): cada comando te pide permiso.');
  }
  function textoUso(s) {
    var p = [];
    if (s.hosts && s.hosts.length) p.push('llamadas a ' + s.hosts.join(', '));
    if (s.comandos) p.push('comandos');
    return p.join(' y ');
  }

  /* prende o apaga el permiso «secreto:<nombre>» de un agente; se guarda al tocarlo, con «Deshacer».
     `sw`: el interruptor (vuelve atrás si falla). `despues()`: tras guardar o deshacer (para repintar lo que dependa). */
  function permisoAgente(idAgente, nombreSecreto, si, sw, despues) {
    var permiso = 'secreto:' + nombreSecreto;
    var ag = App.agente(idAgente), nombreAg = ag ? ag.nombre : idAgente, antes = ((ag && ag.permisos) || []).slice();
    function poner(lista) {
      return api().patch('/api/agentes/' + encodeURIComponent(idAgente), { permisos: lista }).then(function (r) { App.actualizar(r.oficina); if (despues) despues(); });
    }
    poner(antes.filter(function (x) { return x !== permiso; }).concat(si ? [permiso] : [])).then(function () {
      App.guardado(si ? nombreAg + ' puede usar ' + nombreSecreto + '.' : nombreAg + ' ya no usa ' + nombreSecreto + '.',
        function () { poner(antes).then(function () { sw.poner(antes.indexOf(permiso) >= 0); }).catch(App.fallo); });
    }).catch(function (e) { App.fallo(e); sw.poner(!si); });
  }
  function tienePermiso(idAgente, nombreSecreto) {
    var ag = App.agente(idAgente);
    return !!ag && (ag.permisos || []).indexOf('secreto:' + nombreSecreto) >= 0;
  }

  function fechaCorta(iso) {
    var p = String(iso || '').split('-');
    if (p.length !== 3) return iso || '';
    var meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return Number(p[2]) + ' ' + meses[Number(p[1]) - 1] + ' ' + p[0];
  }

  /* ---------------- la sección de Ajustes ---------------- */
  function pintar(crear) {
    var vivo = true, datos = null;
    var A = App.Ajustes;
    var hj = crear({ titulo: 'Secretos', ancho: 720, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Trayendo los secretos…'));

    function recargar(r) {
      if (r && r.secretos) { cache = r; datos = r; dibujar(); return Promise.resolve(); }
      return cargar().then(function (x) { if (!vivo) return; datos = x; err.textContent = ''; dibujar(); }).catch(function (e) { if (vivo) err.textContent = e.message; });
    }
    recargar();

    var AYUDA = 'Lo que pegás acá (un token, un usuario y una clave…) queda guardado en tu compu. Los agentes que elijas lo usan en llamadas a una API o en comandos, pero no ven los valores: la oficina los pone. Lo que cambia algo te pide permiso.';
    function dibujar() {
      App.vaciar(cont);
      var agregar = h('button.btn.chico', { type: 'button', onclick: function () { abrirFormulario(); } }, App.icono('mas'), 'Agregar secreto');
      if (!datos.cifrado) {
        App.add(cont, App.avisoCaja('aviso', [h('b', 'Sin llavero del sistema.'), ' Los secretos se guardan sin cifrar en la carpeta de datos de la app (que los agentes no pueden leer). En la app de escritorio se cifran con el llavero.']));
      }
      if (!datos.secretos.length) {
        agregar.classList.remove('chico'); agregar.classList.add('primario');
        App.add(cont, App.vacio('llave', 'Todavía no hay secretos', 'Agregá uno (por ejemplo, el token o el email y la clave de Cloudflare) y después elegí qué agentes lo pueden usar.', [agregar]));
        return;
      }
      App.add(cont, A.lista('Guardados', datos.secretos.map(filaSecreto), AYUDA, { cuenta: String(datos.secretos.length), accion: agregar }));
    }

    /* el estado de un secreto, como el de cualquier conexión: lo que no anda en rojo; si vence pronto, eso; si anduvo, «Conectado» */
    function estadoDe(s) {
      if (!s.legible) return { estado: 'error', texto: 'No se puede leer' };
      if (s.estado === 'invalido') return { estado: 'error', texto: 'No válido' };
      if (s.vence) {
        var d = s.diasParaVencer;
        if (d < 0) return { estado: 'error', texto: 'Vencido' };
        if (d <= 7) return { insignia: App.estado('te_espera', { texto: d === 0 ? 'Vence hoy' : d === 1 ? 'Vence mañana' : 'Vence en ' + d + ' días', title: 'Vence el ' + fechaCorta(s.vence) }) };
      }
      if (s.estado === 'valido') return { estado: 'conectado' };
      return null;
    }
    function subDe(s) {
      var uso = textoUso(s);
      var quien = s.agentes && s.agentes.length ? 'lo usa ' + s.agentes.map(function (a) { return a.nombre; }).join(', ') : 'nadie lo usa todavía';
      return (uso ? uso.charAt(0).toUpperCase() + uso.slice(1) + ' · ' : '') + quien;
    }
    function itemsDe(s) {
      return [{ texto: 'Ver el detalle y los usos', icono: 'info', accion: function () { verSecreto(s); } },
        { texto: 'Cambiar', icono: 'lapiz', nota: 'valores, hosts, vencimiento', accion: function () { abrirFormulario(s); } },
        '-', { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () { borrar(s); } }];
    }
    /* un secreto: la fila (nombre, para qué es y quién lo usa, su estado), «Probar» a la vista si tiene prueba y lo demás en «⋯»;
       tocarla abre el detalle con sus usos */
    function filaSecreto(s) {
      var e = estadoDe(s);
      /* en el celular no entra: «Probar» va al «⋯» */
      var angosto = App.angosto();
      var probar = s.prueba && !angosto ? A.boton('Probar', function (ev) { probarGuardado(s, ev.currentTarget); }) : null;
      var mas = itemsDe(s);
      if (s.prueba && angosto) mas.unshift({ texto: 'Probar', icono: 'recargar', accion: function () { probarGuardado(s, null); } });
      return App.fila({ marca: 'llave', titulo: s.nombre, sub: subDe(s), estado: e ? e.insignia || A.estadoConexion(e.estado, e.texto) : null,
        principal: probar, mas: mas, alTocar: function () { verSecreto(s); } });
    }

    function probarGuardado(s, boton) {
      if (boton) boton.disabled = true;
      api().post('/api/secretos/' + encodeURIComponent(s.nombre) + '/probar').then(function (r) {
        if (r.ok) App.guardado(r.mensaje); else App.aviso(r.mensaje, true);
        recargar(r);
      }).catch(App.fallo).then(function () { if (boton) boton.disabled = false; });
    }

    function borrar(s) {
      var quienes = (s.agentes || []).map(function (a) { return a.nombre; });
      App.confirmar('¿Borrar «' + s.nombre + '»?',
        'Se borra de tu compu' + (quienes.length ? ' y ' + quienes.join(', ') + (quienes.length === 1 ? ' deja' : ' dejan') + ' de poder usarlo' : '') + '. No se puede deshacer. Si es un token o una clave que no vas a usar más, revocalo también donde lo creaste.',
        'Borrar', true).then(function (si) {
        if (!si) return;
        api().del('/api/secretos/' + encodeURIComponent(s.nombre)).then(function (r) {
          App.guardado('Se borró «' + s.nombre + '».'); recargar(r);
          if (App.E && App.E.oficina) cargarOficina();
        }).catch(App.fallo);
      });
    }

    /* El detalle de un secreto: sus datos en una caja, lo permitido siempre y los últimos usos. Una pantalla de adentro en el
       celular; una hoja encima en la compu. */
    function verSecreto(s) {
      var hp = App.empujar(hj, { titulo: s.nombre, ancho: 600 });
      var datosFila = [
        ['Campos', h('span.aj-valor', s.campos.join(', '))],
        ['Se usa en', h('span.aj-valor', textoUso(s) || 'nada')],
        ['Guardado', h('span.aj-valor', App.hace(s.actualizado))]];
      if (s.vence) datosFila.push(['Vence', h('span.aj-valor', fechaCorta(s.vence))]);
      if (s.encabezados && s.encabezados.length) datosFila.splice(2, 0, ['Encabezados', h('div.aj-valor', s.encabezados.map(function (e) { return h('div', h('code', e.cabecera + ': ' + e.valor)); }))]);
      var siempre = (s.siempre || []).map(function (r) {
        return App.fila({ cmp: true, titulo: r.nombre + ' · ' + r.regla, sub: 'Permitido siempre: no te pregunta',
          principal: A.boton('Quitar', function () {
            api().del('/api/secretos/' + encodeURIComponent(s.nombre) + '/siempre', { agente: r.agente, regla: r.regla }).then(function (x) {
              App.guardado(r.nombre + ' te va a volver a preguntar.'); recargar(x); hp.cerrar();
            }).catch(App.fallo);
          }) });
      });
      /* quién lo puede usar: un interruptor por agente de la oficina (lo mismo que «Usar <nombre>» en su ficha › Permisos) */
      var agentes = ((App.E && App.E.oficina && App.E.oficina.agentes) || []);
      var quienes = agentes.length ? App.caja(agentes.map(function (a) {
        var sw = App.interruptor(tienePermiso(a.id, s.nombre), function (si) {
          permisoAgente(a.id, s.nombre, si, sw, function () { recargar(); });
        }, 'Usar ' + s.nombre + ': ' + a.nombre);
        return App.fila({ marca: a, titulo: a.nombre, sub: a.rol || null, principal: sw });
      })) : h('div.ayuda', 'Todavía no hay agentes en la oficina.');
      var usos = h('div.aj-grupo', App.cargando('Trayendo los usos…'));
      api().get('/api/secretos/' + encodeURIComponent(s.nombre) + '/usos').then(function (r) {
        App.vaciar(usos);
        if (!r.usos.length) { usos.appendChild(h('div.ayuda', 'Todavía no se usó en esta oficina.')); return; }
        App.add(usos, App.caja(r.usos.slice(0, 50).map(function (u) {
          return App.fila({ cmp: true, titulo: u.metodo + ' ' + u.ruta, sub: App.hace(u.ts) + ' · ' + u.nombre,
            estado: App.estado(u.estado === null ? 'fallo' : u.estado < 300 ? 'listo' : u.estado < 500 ? 'te_espera' : 'fallo', { texto: u.estado === null ? 'sin respuesta' : String(u.estado) }) });
        })), h('div.ayuda', 'Solo método y ruta (o el programa, en un comando) y el resultado: nunca los cuerpos, la salida ni los valores.'));
      }).catch(function (e) { App.vaciar(usos).appendChild(App.avisoCaja('error', e.message)); });
      App.add(hp.cuerpo, A.bloques([
        App.grupoForm(datosFila),
        App.seccion('Quién lo puede usar', [quienes, h('div.ayuda', 'Lo usan sin ver los valores. Lo que cambia algo te pide permiso.')]),
        siempre.length ? A.lista('Permitido siempre', siempre) : null,
        App.seccion('Últimos usos', usos)]));
      var probar = s.prueba ? h('button.btn', { type: 'button', onclick: function (ev) { probarGuardado(s, ev.currentTarget); } }, 'Probar') : null;
      App.add(hp.pie, App.acciones(probar ? [probar] : [], [h('button.btn', { type: 'button', onclick: function () { hp.cerrar(); abrirFormulario(s); } }, 'Cambiar'), App.boton.listo(hp)]));
    }

    /* ---- agregar y editar ----
       La misma pantalla de adentro de Ajustes (en el celular, con «‹ Secretos» y Guardar en la barra, anotada en el
       historial; en la compu, una hoja encima). Sin `s`, agrega uno nuevo; con `s`, lo edita: el servicio y el nombre
       quedan fijos, los valores vacíos no cambian y los campos se pueden sumar o sacar (menos los del servicio). */
    function abrirFormulario(s) {
      var editando = !!s;
      var hp = App.empujar(hj, { titulo: editando ? 'Cambiar «' + s.nombre + '»' : 'Agregar secreto', ancho: 600 });
      var servicio = editando ? s.servicio : 'cloudflare';
      var nombre = h('input.campo', { value: editando ? s.nombre : 'cloudflare', maxlength: 40, spellcheck: 'false', autocomplete: 'off', disabled: editando });
      var nombreTocado = false;
      nombre.addEventListener('input', function () { nombreTocado = true; });
      var hosts = h('input.campo', { value: editando ? (s.hosts || []).join(', ') : '', placeholder: 'api.ejemplo.com (vacío = solo comandos)', spellcheck: 'false', autocomplete: 'off' });
      var encab = editorEncabezados(editando && s.servicio === 'otro' ? s.encabezados : []);
      var prueba = h('input.campo', { value: editando ? s.prueba || '' : '', placeholder: '/v1/me (opcional, solo lectura)', spellcheck: 'false', autocomplete: 'off' });
      var enComandos = editando && !!s.comandos;
      var zonaAviso = h('div');
      function pintarAviso() { App.vaciar(zonaAviso); if (enComandos) zonaAviso.appendChild(avisoComandos()); }
      /* dos opciones: un interruptor */
      var comandos = App.interruptor(enComandos, function (si) { enComandos = si; pintarAviso(); }, 'También en comandos');
      var vence = h('input.campo.aj-fecha', { type: 'date', value: editando ? s.vence || '' : '', 'aria-label': 'Vence' });
      var e2 = h('div.error-txt'), resultado = h('div');
      var zonaCampos = h('div.aj-grupo'), campos = null;
      var otro = h('div.aj-bloques',
        App.grupoForm([['Hosts', hosts], ['Ruta de prueba', prueba]], 'Los valores se mandan solo a esos hosts (separados por coma). Sin host, el secreto sirve solo en comandos.'),
        h('div.aj-grupo', h('div.etiqueta-campo', 'Encabezados automáticos (opcional)'), encab,
          h('div.ayuda', 'Van solos cuando un agente nombra el secreto en una llamada. Usá {{campo}} donde va cada valor, por ejemplo Bearer {{token}}.')));
      pintarAviso();
      function deServicio(id) { return servicios().filter(function (y) { return y.id === id; })[0] || { id: id, titulo: id, sub: '', campos: [], hosts: [] }; }
      var zonaServicio;
      if (editando) {
        var sv = deServicio(servicio);
        zonaServicio = App.grupoForm([['Servicio', h('span', sv.titulo + (sv.sub ? ' · ' + sv.sub : ''))]]);
      } else {
        zonaServicio = h('div.aj-grupo', h('div.etiqueta-campo', 'Servicio'), App.elegir({ forma: 'lista',
          opciones: servicios().map(function (x) { return { valor: x.id, titulo: x.titulo, sub: x.sub + (x.hosts.length ? ' · ' + x.hosts.join(', ') : '') }; }),
          valor: servicio, etiqueta: 'Servicio', alCambiar: function (v) {
            servicio = v;
            if (!nombreTocado) nombre.value = v === 'otro' ? '' : v;
            pintarServicio();
          } }));
      }
      function pintarServicio() {
        var x = deServicio(servicio);
        otro.classList.toggle('oculto', servicio !== 'otro');
        App.vaciar(zonaCampos);
        campos = editorCampos(editando
          ? s.campos.map(function (c) { return { nombre: c, guardado: true, fijo: x.campos.indexOf(c) >= 0 }; })
          : servicio === 'otro' ? [{ nombre: '' }] : x.campos.map(function (c) { return { nombre: c, fijo: true }; }));
        App.add(zonaCampos, h('div.etiqueta-campo', 'Campos'), campos,
          h('div.ayuda', editando ? 'Dejá vacío lo que no cambia. Un valor nuevo reemplaza al guardado (por ejemplo, cuando lo rotás donde lo creaste).'
            : servicio === 'otro' ? 'Los que pida la app: token, usuario, clave, account_id… Los agentes los nombran como {{nombre.campo}}.' : 'Podés sumar otros campos (por ejemplo account_id).'));
      }
      pintarServicio();
      function cuerpo() {
        var c = { campos: campos.valores(), comandos: enComandos };
        if (!editando) c.servicio = servicio;
        if (servicio === 'otro') { c.hosts = hosts.value; c.encabezados = encab.valor(); c.prueba = prueba.value.trim() || (editando ? null : undefined); }
        return c;
      }
      var hayPrueba = !editando || !!s.prueba || servicio === 'otro';
      var probar = hayPrueba ? h('button.btn', { title: editando ? 'Prueba lo guardado' : '', onclick: function () {
        var pedido;
        if (editando) pedido = api().post('/api/secretos/' + encodeURIComponent(s.nombre) + '/probar');
        else { var c; try { c = cuerpo(); } catch (ex) { e2.textContent = ex.message; return; } pedido = api().post('/api/secretos/probar', c); }
        e2.textContent = ''; App.add(App.vaciar(resultado), App.avisoCaja('info', 'Probando…', { giro: true })); probar.disabled = true;
        pedido.then(function (r) {
          var t = r.mensaje + (editando ? ' (lo guardado)' : '');
          App.add(App.vaciar(resultado), r.ok ? App.avisoCaja('info', t, { icono: 'ok' }) : App.avisoCaja('error', t));
          if (editando && r.secretos) { cache = r; datos = r; }
        }).catch(function (e) { App.vaciar(resultado); e2.textContent = e.message; }).then(function () { probar.disabled = false; });
      } }, 'Probar') : null;
      var guardar = h('button.btn.primario', { onclick: function () {
        var c; try { c = cuerpo(); } catch (ex) { e2.textContent = ex.message; return; }
        if (editando) c.vence = vence.value || null;
        else { c.nombre = nombre.value; if (vence.value) c.vence = vence.value; }
        var cambianValores = editando && Object.keys(c.campos).some(function (k) { return c.campos[k] !== null; });
        e2.textContent = ''; guardar.disabled = true;
        var pedido = editando ? api().put('/api/secretos/' + encodeURIComponent(s.nombre), c) : api().post('/api/secretos', c);
        pedido.then(function (r) {
          campos.vaciar();
          App.guardado(editando ? (cambianValores ? 'Cambiado «' + s.nombre + '». Los permisos siguen igual.' : 'Guardado.')
            : 'Guardado «' + String(c.nombre).trim().toLowerCase() + '». Elegí quién lo puede usar.');
          hp.cerrar(); recargar(r);
          /* uno nuevo: se abre su detalle, donde se elige quién lo usa */
          var nuevo = !editando && r && r.secretos && r.secretos.filter(function (x) { return x.nombre === String(c.nombre).trim().toLowerCase(); })[0];
          if (nuevo) verSecreto(nuevo);
        }).catch(function (e) { e2.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      App.add(hp.cuerpo, A.bloques([
        zonaServicio,
        App.grupoForm([['Nombre', nombre]], editando ? 'El nombre no cambia: es como lo llaman los agentes y los permisos.' : 'Como lo llaman los agentes y los permisos.'),
        zonaCampos,
        otro,
        h('div.aj-grupo', A.grupo(null, [App.ajuste('También en comandos', 'wrangler, scripts…', comandos)]), zonaAviso),
        App.grupoForm([['Vence', vence]], 'Opcional: la oficina te avisa unos días antes.'),
        App.avisoCaja('aviso', 'Los valores no se vuelven a mostrar: ni a vos, ni a los agentes. Pegalos solo acá, no en un chat ni en un archivo. Si creás un token para esto, dale los permisos mínimos (por ejemplo, en Cloudflare: DNS de una sola zona).'),
        resultado, e2]));
      App.add(hp.pie, App.acciones(probar ? [probar] : [], [App.boton.cancelar(hp, 'Cancelar', function () { campos.vaciar(); hp.cerrar(); }), App.boton.principal(guardar, { abajo: true })]));
      if (!editando) setTimeout(function () { try { var f = zonaCampos.querySelector('input:not([disabled])[type=password]'); if (f) f.focus({ preventScroll: true }); } catch (e) {} }, 0);
    }
  }

  /* al borrar uno, el backend le saca el permiso a los agentes: se trae la oficina de nuevo */
  function cargarOficina() { if (App.recargarOficina) App.recargarOficina().catch(function () {}); }

  /* ---------------- la ficha del agente › Permisos ----------------
     Un interruptor «Usar <nombre>» por secreto guardado (permiso «secreto:<nombre>»). Se guarda al tocarlo, con «Deshacer». */
  function seccionAgente(a) {
    var id = a.id;
    var cont = h('div');   // la caja (App.caja) con una fila por secreto
    var el = App.seccion('Secretos', cont);
    function fila(s) {
      var sw = App.interruptor(tienePermiso(id, s.nombre), function (si) { permisoAgente(id, s.nombre, si, sw); }, 'Usar ' + s.nombre);
      var uso = textoUso(s);
      var sub = (uso ? uso.charAt(0).toUpperCase() + uso.slice(1) + ', sin ver los valores.' : 'Sin ver los valores.') + ' Lo que cambia algo te pide permiso.';
      if (s.estado === 'invalido') sub = s.hosts && s.hosts.length ? 'La API lo rechazó: revisalo en Ajustes › Secretos.' : 'Ya no existe.';
      return App.fila({ marca: 'llave', tono: s.estado === 'invalido' ? 'error' : null, titulo: 'Usar ' + s.nombre, sub: sub, sub2: true, principal: sw });
    }
    function dibujar(r) {
      App.vaciar(cont);
      var lista = (r && r.secretos) || [];
      /* un permiso de un secreto que ya no existe: se ve para poder sacarlo */
      var huerfanos = ((App.agente(id) || a).permisos || []).filter(function (p) { return p.indexOf('secreto:') === 0 && !lista.some(function (s) { return 'secreto:' + s.nombre === p; }); });
      if (!lista.length && !huerfanos.length) {
        cont.appendChild(App.caja(App.fila({ marca: 'llave', titulo: 'Todavía no hay secretos', sub: 'Tokens, usuarios y claves (Cloudflare, GitHub…) que el agente usa sin verlos', sub2: true,
          principal: h('button.btn.chico', { type: 'button', onclick: function () { App.Ajustes.abrir('secretos'); } }, 'Agregar') })));
        return;
      }
      cont.appendChild(App.caja(lista.map(fila).concat(huerfanos.map(function (p) { return fila({ nombre: p.slice(8), hosts: [], estado: 'invalido' }); }))));
    }
    if (cache) dibujar(cache); else cont.appendChild(App.cargando(''));
    cargar().then(dibujar).catch(function () { if (!cache) App.vaciar(cont); });
    return el;
  }

  return { pintar: pintar, seccionAgente: seccionAgente };
})();
